import { parsePage, parseLimit } from '../../shared/utils/pagination';
import type { Request, RequestHandler } from 'express';
import { AppError } from '../../shared/errors/app-error';
import { cloudinaryService, discardUnusedImage } from '../../shared/services/cloudinary.service';
import { usersService } from './users.service';
import type { ChangePasswordInput, UpdateProfileInput } from './users.types';

const getAuthenticatedUserId = (req: Request): string => {
  if (!req.user?.id) {
    throw new AppError('Authentication is required', 401);
  }

  return req.user.id;
};

export const getProfile: RequestHandler = async (req, res, next) => {
  try {
    const user = res.locals.profile ?? await usersService.getProfile(getAuthenticatedUserId(req));

    res.status(200).json({
      success: true,
      message: 'User profile fetched successfully',
      data: user,
    });
  } catch (error) {
    next(error);
  }
};

export const updateProfile: RequestHandler = async (req, res, next) => {
  try {
    const payload = req.body as Omit<UpdateProfileInput, 'userId'>;

    const user = await usersService.updateProfile({
      ...payload,
      userId: getAuthenticatedUserId(req),
    });

    res.status(200).json({
      success: true,
      message: 'User profile updated successfully',
      data: user,
    });
  } catch (error) {
    next(error);
  }
};

export const updateUserAvatar: RequestHandler = async (req, res, next) => {
  let uploaded: string | undefined;
  try {
    const userId = getAuthenticatedUserId(req);

    if (!req.file || !req.file.buffer) {
      throw new AppError('Avatar image is required', 400);
    }

    const existingUser = await usersService.getProfile(userId);
    const uploadResult = await cloudinaryService.uploadImageStream(req.file.buffer, 'qaza/users');
    uploaded = uploadResult.public_id;
    const user = await usersService.updateAvatar(userId, uploadResult.secure_url, uploadResult.public_id);
    uploaded = undefined;

    await discardUnusedImage(existingUser.avatarPublicId);
    res.status(200).json({
      success: true,
      message: 'Avatar updated successfully',
      data: user,
    });
  } catch (error) {
    await discardUnusedImage(uploaded);
    next(error);
  }
};

export const changePassword: RequestHandler = async (req, res, next) => {
  try {
    const payload = req.body as Omit<ChangePasswordInput, 'userId'>;
    const user = await usersService.changePassword({
      userId: getAuthenticatedUserId(req),
      ...payload,
    });

    res.status(200).json({
      success: true,
      message: 'Password changed successfully',
      data: user,
    });
  } catch (error) {
    next(error);
  }
};

export const softDeleteAccount: RequestHandler = async (req, res, next) => {
  try {
    const user = await usersService.softDeleteAccount(getAuthenticatedUserId(req));

    res.status(200).json({
      success: true,
      message: 'User account soft deleted successfully',
      data: user,
    });
  } catch (error) {
    next(error);
  }
};

export const getAllUsers: RequestHandler = async (req, res, next) => {
  try {
    const page = parsePage(req.query.page);
    const limit = parseLimit(req.query.limit);

    const users = await usersService.getAllUsers(page, limit);

    res.status(200).json({
      success: true,
      message: 'Active users fetched successfully',
      data: users,
    });
  } catch (error) {
    next(error);
  }
};

export const getUserDonations: RequestHandler = async (req, res, next) => {
  try {
    const donations = await usersService.getUserDonations(getAuthenticatedUserId(req), parsePage(req.query.page), parseLimit(req.query.limit, 100));

    res.status(200).json({
      success: true,
      message: 'User donations fetched successfully',
      data: donations,
    });
  } catch (error) {
    next(error);
  }
};
