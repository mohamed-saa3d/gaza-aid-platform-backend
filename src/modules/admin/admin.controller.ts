import { getAccessToken } from '../../shared/middlewares/auth.middleware';
import { rotateSession, endSession } from '../auth/sessions';
import type { RequestHandler } from 'express';
import { sessionCookie, cookieBaseOptions } from '../auth/session-cookies';
import { adminService } from './admin.service';
import { AppError } from '../../shared/errors/app-error';

const adminCookieNames = {
  access: 'adminAccessToken',
  refresh: 'adminRefreshToken',
  role: 'adminRole',
};

export const adminLogin: RequestHandler = async (req, res, next) => {
  try {
    const { email, password } = req.body as { email: string; password: string };
    const { accessToken, refreshToken, admin } = await adminService.login({ email, password });

    res.cookie(adminCookieNames.access, accessToken, sessionCookie(accessToken));
    res.cookie(adminCookieNames.refresh, refreshToken, sessionCookie(refreshToken));
    res.cookie(adminCookieNames.role, admin.role, sessionCookie(refreshToken));

    res.status(200).json({
      success: true,
      message: 'Admin logged in successfully',
      data: { accessToken, admin },
    });
  } catch (error) {
    next(error);
  }
};

export const refreshAdminToken: RequestHandler = async (req, res, next) => {
  try {
    const refreshToken = req.cookies?.adminRefreshToken;

    if (!refreshToken) {
      throw new AppError('Refresh token is missing', 401);
    }

    const { accessToken, refreshToken: rotatedRefreshToken, role } =
      await rotateSession(refreshToken, true);

    res.cookie(adminCookieNames.access, accessToken, sessionCookie(accessToken));
    res.cookie(adminCookieNames.refresh, rotatedRefreshToken, sessionCookie(rotatedRefreshToken));
    res.cookie(adminCookieNames.role, role, sessionCookie(rotatedRefreshToken));

    res.status(200).json({
      success: true,
      message: 'Access token refreshed successfully',
      data: { accessToken },
    });
  } catch (error) {
    next(error);
  }
};

export const logoutAdmin: RequestHandler = async (req, res, next) => {
  try {
    const token = req.cookies?.adminRefreshToken;
    await endSession(token, getAccessToken(req, 'admin'), true);
    res.clearCookie(adminCookieNames.access, cookieBaseOptions);
    res.clearCookie(adminCookieNames.refresh, cookieBaseOptions);
    res.clearCookie(adminCookieNames.role, cookieBaseOptions);

    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const getAdminProfile: RequestHandler = async (req, res, next) => {
  try {
    const admin = await adminService.getProfile(req.user!.id);

    res.status(200).json({
      success: true,
      message: 'Admin profile fetched successfully',
      data: admin,
    });
  } catch (error) {
    next(error);
  }
};
