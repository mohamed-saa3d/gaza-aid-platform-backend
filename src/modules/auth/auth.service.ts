import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Role, AdminRole } from '@prisma/client';
import { prisma } from '../../shared/database/prisma';
import { AppError } from '../../shared/errors/app-error';
import { isPrismaKnownRequestError } from '../../shared/utils/prisma-error';
import { signRefreshToken, signToken, verifyRefreshToken } from '../../shared/utils/jwt';
import { emailService } from '../../shared/services/email.service';
import { notSoftDeleted } from '../../shared/utils/soft-delete';
import { issue, consume, pending } from './otp';
import { userSelect } from './auth.constants';
import type { LoginInput, PendingRegistration, RegisterInput } from './auth.types';

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const normalizeEmail = (email: string): string => email.trim().toLowerCase();
const generateOTP = () => Math.floor(100000 + Math.random() * 900000).toString();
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
      // Account eligibility may have changed since the lookup.
      try {
        return await prisma.user.update({
          where: { id: user.id, email, isEmailVerified: false, ...notSoftDeleted },
          data: { isEmailVerified: true }, select: userSelect,
        });
      } catch (error) {
        if (isPrismaKnownRequestError(error, 'P2025')) {
          throw new AppError('Invalid or expired code', 400);
        }
        throw error;
      }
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

  async forgotPassword(email: string) {
    const normalizedEmail = normalizeEmail(email);
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });

    if (!user) {
      return {
        message: 'Password reset OTP sent to your email',
        redirectTo: '/reset-password',
      };
    }

    const otp = generateOTP();
    const otpHash = hashToken(otp);
    const resetExpires = new Date(Date.now() + 15 * 60 * 1000);

    await prisma.authToken.create({
      data: {
        token: otpHash,
        type: 'PASSWORD_RESET',
        expiresAt: resetExpires,
        user: { connect: { id: user.id } },
      },
    });

    await emailService.sendPasswordResetEmail(normalizedEmail, otp);
    return {
      message: 'Password reset OTP sent to your email',
      redirectTo: '/reset-password',
    };
  },

  async resetPassword(otp: string, newPassword: string) {
    const tokenHash = hashToken(otp);
    const authToken = await prisma.authToken.findFirst({
      where: { token: tokenHash, type: 'PASSWORD_RESET' },
      select: {
        id: true,
        userId: true,
        type: true,
        expiresAt: true,
      },
    });

    if (
      !authToken ||
      authToken.type !== 'PASSWORD_RESET' ||
      authToken.expiresAt <= new Date()
    ) {
      throw new AppError('Invalid or expired password reset token', 400);
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const [user] = await prisma.$transaction([
      prisma.user.update({
        where: { id: authToken.userId },
        data: { password: passwordHash },
        select: userSelect,
      }),
      prisma.authToken.delete({ where: { id: authToken.id } }),
      prisma.refreshSession.updateMany({
        where: { userId: authToken.userId },
        data: { revokedAt: new Date() },
      }),
    ]);

    return user;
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
