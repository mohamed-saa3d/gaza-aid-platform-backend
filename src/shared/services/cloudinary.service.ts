import { cloudinary } from '../../config/cloudinary.config';
const streamifier = require('streamifier');

export const cloudinaryService = {
  uploadImageStream: (fileBuffer: Buffer, folderName = 'qaza/projects') => {
    return new Promise<{ secure_url: string; public_id: string }>((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        { folder: folderName, resource_type: 'image', timeout: 10000 },
        (error, result) => {
          if (error) return reject(error);
          if (!result) return reject(new Error('No result from Cloudinary')); 

          resolve({ secure_url: result.secure_url as string, public_id: result.public_id as string });
        },
      );

      streamifier.createReadStream(fileBuffer).pipe(uploadStream);
    });
  },

  deleteImage: async (publicId: string) => {
    if (!publicId) return null;
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("Image cleanup timeout")), 10000).unref();
    });
    return Promise.race([cloudinary.uploader.destroy(publicId), timeout]);
  },

  extractPublicIdFromUrl: (url: string): string | null => {
    if (!url) return null;
    // Cloudinary URLs generally contain /v<version>/<public_id>.<ext>
    const match = url.match(/\/v\d+\/(.+)\.[a-zA-Z0-9]+$/);
    if (!match) return null;
    return match[1];
  },
};

// Delete only assets unreferenced after the database write. If the database
// cannot confirm the outcome, leave the asset available for reconciliation.
export async function discardUnusedImage(id?: string | null) {
  if (!id) return;
  try {
    const { prisma } = await import('../database/prisma.js');
    const select = { id: true };
    const refs = await Promise.all([
      prisma.project.findFirst({ where: { imgPublicId: id }, select }),
      prisma.news.findFirst({ where: { imgPublicId: id }, select }),
      prisma.user.findFirst({ where: { avatarPublicId: id }, select }),
    ]);
    if (!refs.some(Boolean)) await cloudinaryService.deleteImage(id);
  } catch {
    console.warn('Image cleanup deferred');
  }
}
