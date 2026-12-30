import { authService } from '../auth/auth.service';
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma';
import { AppError } from '../../shared/errors/app-error';
import { notSoftDeleted } from '../../shared/utils/soft-delete';
import { userSelect } from './users.constants';
import type { ChangePasswordInput, UpdateProfileInput } from './users.types';

export const usersService = {
  async getProfile(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { ...userSelect, deletedAt: true },
    });

    if (!user || user.deletedAt) {
      throw new AppError('User was not found', 404);
    }

    const { deletedAt, ...safeUser } = user;
    return safeUser;
  },

  async updateProfile(input: UpdateProfileInput) {
    try {
      const updateData: Record<string, unknown> = {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.avatar !== undefined ? { avatar: input.avatar } : {}),
        ...(input.avatarPublicId !== undefined ? { avatarPublicId: input.avatarPublicId } : {}),
      };

      const updateResult = await prisma.user.updateMany({
        where: { id: input.userId, ...notSoftDeleted },
        data: updateData,
      });

      if (updateResult.count === 0) {
        throw new AppError('User was not found', 404);
      }

      return prisma.user.findUnique({
        where: { id: input.userId },
        select: userSelect,
      });
    } catch (error) {
      throw error;
    }
  },

  async updateAvatar(userId: string, avatarUrl: string, avatarPublicId?: string) {
    const updateResult = await prisma.user.updateMany({
      where: { id: userId, ...notSoftDeleted },
      data: { avatar: avatarUrl, ...(avatarPublicId ? { avatarPublicId } : {}) },
    });

    if (updateResult.count === 0) {
      throw new AppError('User was not found', 404);
    }

    return prisma.user.findUnique({
      where: { id: userId },
      select: userSelect,
    });
  },

  async changePassword(input: ChangePasswordInput) {
    return authService.changePassword(input.userId, input.oldPassword, input.newPassword);
  },

  async softDeleteAccount(userId: string) {
    return prisma.$transaction(async tx => {
      const result = await tx.user.updateMany({
        where: { id: userId, ...notSoftDeleted },
        data: { deletedAt: new Date() },
      });
      if (!result.count) throw new AppError('User was not found', 404);
      await tx.refreshSession.updateMany({ where: { userId }, data: { revokedAt: new Date() } });
      return tx.user.findUnique({ where: { id: userId }, select: userSelect });
    });
  },

  async getAllUsers(page: number, limit: number) {
    return prisma.user.findMany({
      where: notSoftDeleted,
      select: userSelect,
      orderBy: { createdAt: 'desc' },
      skip: (Math.max(page, 1) - 1) * Math.max(limit, 1),
      take: Math.max(limit, 1),
    });
  },

  getUserDonations(userId: string, page = 1, limit = 100) {
    return prisma.donation.findMany({
      skip: (page - 1) * limit, take: limit,
      where: { userId },
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        project: {
          select: {
            id: true,
            titleAr: true,
            titleEn: true,
            imgUrl: true,
            status: true,
          },
        },
      },
    });
  },
};
