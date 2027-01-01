import { Router } from 'express';
import { requireAuth } from '../../shared/authorization';
import { validateRequest } from '../../shared/middlewares/validate.middleware';
import {
  generalAuthLimiter,
  loginLimiter,
  verificationLimiter,
  resendLimiter,
  recoveryLimiter,
  resetLimiter,
  loginAccountLimiter,
  registerLimiter,
} from '../../shared/middlewares/rate-limiter.middleware';
import {
  changePassword,
  forgotPassword,
  login,
  logoutUser,
  refreshUserToken,
  register,
  resendOtp,
  resetPassword,
  verifyEmail,
} from './auth.controller';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendOtpSchema,
  resetPasswordSchema,
  refreshTokenSchema,
  verifyEmailSchema,
} from './auth.validation';

export const authRoutes = Router();

authRoutes.post('/register', registerLimiter, validateRequest(registerSchema), register);
authRoutes.post('/login', loginLimiter, validateRequest(loginSchema), loginAccountLimiter, login);
authRoutes.post('/user/refresh', generalAuthLimiter, validateRequest(refreshTokenSchema), refreshUserToken);
authRoutes.post('/user/logout', generalAuthLimiter, logoutUser);
authRoutes.post('/verify-email', verificationLimiter, validateRequest(verifyEmailSchema), verifyEmail);
authRoutes.post('/resend-otp', resendLimiter, validateRequest(resendOtpSchema), resendOtp);
authRoutes.post('/forgot-password', recoveryLimiter, validateRequest(forgotPasswordSchema), forgotPassword);
authRoutes.post('/reset-password', resetLimiter, validateRequest(resetPasswordSchema), resetPassword);
authRoutes.post('/change-password', requireAuth, generalAuthLimiter, validateRequest(changePasswordSchema), changePassword);
