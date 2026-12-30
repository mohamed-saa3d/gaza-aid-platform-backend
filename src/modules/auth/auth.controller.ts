import { getAccessToken } from '../../shared/middlewares/auth.middleware';
import { rotateSession, endSession } from '../auth/sessions';
import type { Request, RequestHandler } from 'express';
import { sessionCookie, cookieBaseOptions } from '../auth/session-cookies';
import { AppError } from '../../shared/errors/app-error';
import { authService } from './auth.service';

const userCookieNames = {
  access: 'userAccessToken',
  refresh: 'userRefreshToken',
  role: 'userRole',
};

const getAuthenticatedUserId = (req: Request): string => {
  if (!req.user?.id) {
    throw new AppError('Authentication is required', 401);
  }

  return req.user.id;
};

export const register: RequestHandler = async (req, res, next) => {
  try {
    console.info(`[Auth] Incoming register request from ${req.ip}`);
    const { message, redirectTo } = await authService.register(req.body);

    res.status(201).json({
      success: true,
      message,
      data: { redirectTo },
    });
  } catch (error) {
    next(error);
  }
};

export const login: RequestHandler = async (req, res, next) => {
  try {
    const { accessToken, refreshToken, user } = await authService.login(req.body);

    res.cookie(userCookieNames.access, accessToken, sessionCookie(accessToken));
    res.cookie(userCookieNames.refresh, refreshToken, sessionCookie(refreshToken));
    res.cookie(userCookieNames.role, user.role, sessionCookie(refreshToken));

    res.status(200).json({
      success: true,
      message: 'User logged in successfully',
      data: {
        accessToken,
        user,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const verifyEmail: RequestHandler = async (req, res, next) => {
  try {
    const user = await authService.verifyEmail(req.body.email, req.body.otp);

    res.status(200).json({
      success: true,
      message: 'Email verified successfully',
      data: { user },
    });
  } catch (error) {
    next(error);
  }
};

export const resendOtp: RequestHandler = async (req, res, next) => {
  try {
    console.info(`[Auth] Incoming resend-otp request from ${req.ip}`);
    const { message, redirectTo } = await authService.resendVerificationOtp(req.body.email);

    res.status(200).json({
      success: true,
      message,
      data: { redirectTo },
    });
  } catch (error) {
    next(error);
  }
};

export const forgotPassword: RequestHandler = async (req, res, next) => {
  try {
    const { message, redirectTo } = await authService.forgotPassword(req.body.email);

    res.status(200).json({
      success: true,
      message,
      data: { redirectTo },
    });
  } catch (error) {
    next(error);
  }
};

export const refreshUserToken: RequestHandler = async (req, res, next) => {
  try {
    const refreshTokenValue = req.cookies?.userRefreshToken;
    if (!refreshTokenValue) {
      throw new AppError('Refresh token is missing', 401);
    }

    const { accessToken, refreshToken: rotatedRefreshToken, role } =
      await rotateSession(refreshTokenValue, false);

    res.cookie(userCookieNames.access, accessToken, sessionCookie(accessToken));
    res.cookie(userCookieNames.refresh, rotatedRefreshToken, sessionCookie(rotatedRefreshToken));
    res.cookie(userCookieNames.role, role, sessionCookie(rotatedRefreshToken));

    res.status(200).json({
      success: true,
      message: 'Access token refreshed successfully',
      data: { accessToken },
    });
  } catch (error) {
    next(error);
  }
};

export const logoutUser: RequestHandler = async (req, res, next) => {
  try {
    const refreshToken = req.cookies?.userRefreshToken;

    await endSession(refreshToken, getAccessToken(req, 'user'), false);

    res.clearCookie('userAccessToken', cookieBaseOptions);
    res.clearCookie('userRefreshToken', cookieBaseOptions);
    res.clearCookie('userRole', cookieBaseOptions);

    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const resetPassword: RequestHandler = async (req, res, next) => {
  try {
    await authService.resetPassword(req.body.email, req.body.otp, req.body.newPassword);

    res.status(200).json({
      success: true,
      message: 'Password reset successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const changePassword: RequestHandler = async (req, res, next) => {
  try {
    const user = await authService.changePassword(
      getAuthenticatedUserId(req),
      req.body.oldPassword,
      req.body.newPassword,
    );

    res.status(200).json({
      success: true,
      message: 'Password changed successfully',
      data: user,
    });
  } catch (error) {
    next(error);
  }
};
