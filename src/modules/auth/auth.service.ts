import { notSoftDeleted } from '../../shared/utils/soft-delete';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Role, AdminRole } from '@prisma/client';
import { prisma } from '../../shared/database/prisma';
import { AppError } from '../../shared/errors/app-error';
import { isPrismaKnownRequestError } from '../../shared/utils/prisma-error';
import { signRefreshToken, signToken, verifyRefreshToken } from '../../shared/utils/jwt';
import { emailService } from '../../shared/services/email.service';
import { issue, consume, pending } from './otp';
import { userSelect } from './auth.constants';
import type { LoginInput, PendingRegistration, RegisterInput } from './auth.types';

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const normalizeEmail = (email: string): string => email.trim().toLowerCase();
type ResetTarget = { id: string; version: string };
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const createRefreshSession = async (userId: string, role: string) => {
  const sessionId = crypto.randomUUID();
  const refreshToken = signRefreshToken({ id: userId, role, sessionId });

  await prisma.refreshSession.create({
    data: {
      id: sessionId,
      userId,
      familyId: crypto.randomUUID(),
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    },
  });

  return refreshToken;
};

export const authService = {
  async register(input: RegisterInput) {
    const email = normalizeEmail(input.email);
    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existingUser) {
      throw new AppError('A user with this email already exists', 409);
    }

    await issue<PendingRegistration>('verify', email, {
      name: input.name.trim(),
      passwordHash: await bcrypt.hash(input.password, 12),
      image: input.image,
    }, emailService.sendVerificationEmail);
    return { message: 'Check your inbox to verify your email', redirectTo: '/verify-otp' };
  },

  async resendVerificationOtp(address: string) {
    const email = normalizeEmail(address);
    const previous = await pending<PendingRegistration>('verify', email);
    if (previous) {
      await issue('verify', email, previous.data, emailService.sendVerificationEmail, previous.id);
    } else {
      const user = await prisma.user.findUnique({ where: { email } });
      if (user && !user.deletedAt && !user.isEmailVerified) {
        await issue('verify', email, { existingId: user.id }, emailService.sendVerificationEmail);
      }
    }
    return { message: 'If verification is pending, check your inbox', redirectTo: '/verify-otp' };
  },

  async login(input: LoginInput) {
    const email = normalizeEmail(input.email);
    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      throw new AppError('Invalid email or password', 401);
    }

    if (!user.isEmailVerified) {
      throw new AppError('Please verify your email address before logging in', 403);
    }

    const isPasswordValid = await bcrypt.compare(input.password, user.password);

    if (!isPasswordValid) {
      throw new AppError('Invalid email or password', 401);
    }

    const accessToken = signToken({
      id: user.id,
      role: user.role,
      email: user.email,
    });

    const refreshToken = await createRefreshSession(user.id, user.role);

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        avatar: user.avatar,
        role: user.role,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    };
  },

  async refreshUserAccessToken(refreshToken: string) {
    const payload = verifyRefreshToken(refreshToken);

    if (payload.isAdmin === true || !payload.sessionId) {
      throw new AppError('Refresh token is invalid or expired', 401);
    }

    try {
      const tokenHash = hashToken(refreshToken);
      const session = await prisma.refreshSession.findFirst({
        where: {
          tokenHash,
        },
        select: {
          id: true,
          familyId: true,
          userId: true,
          revokedAt: true,
          expiresAt: true,
        },
      });

      if (
        !session ||
        session.id !== payload.sessionId ||
        session.userId !== payload.id ||
        session.revokedAt ||
        session.expiresAt <= new Date()
      ) {
        throw new AppError('Refresh token is invalid or expired', 401);
      }

      const user = await prisma.user.findUnique({
        where: { id: session.userId },
        select: { id: true, role: true, deletedAt: true },
      });

      if (!user || user.deletedAt) {
        throw new AppError('Refresh token is invalid or user no longer exists', 401);
      }

      const revoked = await prisma.refreshSession.updateMany({
        where: {
          id: session.id,
          tokenHash,
        },
        data: {
          revokedAt: new Date(),
          tokenHash: crypto.randomBytes(32).toString('hex'),
        },
      });

      if (revoked.count !== 1) {
        throw new AppError('Refresh token has already been used', 401);
      }

      const nextSessionId = crypto.randomUUID();
      const nextRefreshToken = signRefreshToken({
        id: user.id,
        role: user.role,
        sessionId: nextSessionId,
      });

      await prisma.refreshSession.create({
        data: {
          id: nextSessionId,
          userId: user.id,
          familyId: session.familyId,
          tokenHash: hashToken(nextRefreshToken),
          expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        },
      });

      return {
        accessToken: signToken({
          id: user.id,
          role: user.role,
        }),
        refreshToken: nextRefreshToken,
        role: user.role,
      };
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      throw new AppError('Unable to refresh session. Please log in again.', 401);
    }
  },

  async refreshAdminAccessToken(refreshToken: string) {
    const payload = verifyRefreshToken(refreshToken);

    if (
      payload.isAdmin !== true ||
      !payload.sessionId ||
      (payload.role !== AdminRole.ADMIN)
    ) {
      throw new AppError('Refresh token is invalid or expired', 401);
    }

    const nextSessionId = crypto.randomUUID();
    const nextRefreshToken = signRefreshToken({
      id: payload.id,
      role: payload.role,
      email: payload.email,
      isAdmin: true,
      sessionId: nextSessionId,
    });

    return {
      accessToken: signToken({
        id: payload.id,
        role: payload.role,
        email: payload.email,
        isAdmin: true,
      }),
      refreshToken: nextRefreshToken,
      role: payload.role,
    };
  },

  async revokeRefreshToken(refreshToken: string) {
    await prisma.refreshSession.updateMany({
      where: { tokenHash: hashToken(refreshToken) },
      data: {
        revokedAt: new Date(),
        tokenHash: crypto.randomBytes(32).toString('hex'),
      },
    });
  },

  async verifyEmail(address: string, otp: string) {
    const email = normalizeEmail(address);
    const data = await consume<PendingRegistration>('verify', email, otp);
    if ('existingId' in data) {
      const user = await prisma.user.findUnique({ where: { email } });
      if (!user || user.id !== data.existingId || user.deletedAt || user.isEmailVerified) {
        throw new AppError('Invalid or expired code', 400);
      }
      return prisma.user.update({
        where: { id: user.id, email, isEmailVerified: false },
        data: { isEmailVerified: true }, select: userSelect,
      });
    }
    try {
      return await prisma.user.create({
        data: {
          name: data.name, email, password: data.passwordHash, avatar: data.image,
          role: Role.DONOR, isEmailVerified: true,
        },
        select: userSelect,
      });
    } catch (error) {
      if (isPrismaKnownRequestError(error, 'P2002')) {
        throw new AppError('A user with this email already exists', 409);
      }
      throw error;
    }
  },

  async forgotPassword(address: string) {
    const email = normalizeEmail(address);
    const user = await prisma.user.findUnique({ where: { email } });
    const eligible = user && !user.deletedAt && user.isEmailVerified;
    // Apply the same cooldown for unknown addresses without sending them mail.
    await issue<ResetTarget>('reset', email,
      eligible ? { id: user.id, version: hashToken(user.password) } : { id: '', version: '' },
      eligible ? emailService.sendPasswordResetEmail : async () => {},
    );
    return { message: 'If the account is eligible, check your inbox', redirectTo: '/reset-password' };
  },

  async resetPassword(address: string, otp: string, newPassword: string) {
    const email = normalizeEmail(address);
    const target = await consume<ResetTarget>('reset', email, otp);
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || user.id !== target.id || user.deletedAt || !user.isEmailVerified ||
        hashToken(user.password) !== target.version) {
      throw new AppError('Invalid or expired code', 400);
    }
    return this.replacePassword(user.id, user.password, newPassword);
  },

  async replacePassword(userId: string, previous: string, newPassword: string) {
    const password = await bcrypt.hash(newPassword, 12);
    return prisma.$transaction(async tx => {
      const updated = await tx.user.updateMany({
        where: { id: userId, password: previous, ...notSoftDeleted },
        data: { password },
      });
      if (updated.count !== 1) throw new AppError('Account changed, please retry', 409);
      await tx.refreshSession.updateMany({ where: { userId }, data: { revokedAt: new Date() } });
      return tx.user.findUniqueOrThrow({ where: { id: userId }, select: userSelect });
    });
  },

  async changePassword(userId: string, oldPassword: string, newPassword: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { password: true },
    });

    if (!user) {
      throw new AppError('User was not found', 404);
    }

    const isPasswordValid = await bcrypt.compare(oldPassword, user.password);

    if (!isPasswordValid) {
      throw new AppError('Old password is incorrect', 401);
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const [updatedUser] = await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: { password: passwordHash },
        select: userSelect,
      }),
      prisma.refreshSession.updateMany({
        where: { userId },
        data: { revokedAt: new Date() },
      }),
    ]);

    return updatedUser;
  },
};
