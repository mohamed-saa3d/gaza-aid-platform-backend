import { z } from 'zod';

export const registerSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters'),
    email: z.email('Invalid email address').trim().toLowerCase(),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    image: z.string().trim().url('Invalid image URL').optional(),
  }),
});

export const loginSchema = z.object({
  body: z.object({
    email: z.email('Invalid email address').trim().toLowerCase(),
    password: z.string().min(1, 'Password is required'),
  }),
});

export const verifyEmailSchema = z.object({
  body: z.object({
    email: z.email('Invalid email address').trim().toLowerCase(),
    otp: z.string().trim().regex(/^[0-9]{6}$/, 'OTP must be a 6-digit number'),
  }),
});

export const resendOtpSchema = z.object({
  body: z.object({
    email: z.email('Invalid email address').trim().toLowerCase(),
  }),
});

export const forgotPasswordSchema = z.object({
  body: z.object({
    email: z.email('Invalid email address').trim().toLowerCase(),
  }),
});

export const refreshTokenSchema = z.object({
  body: z.object({}).optional(),
});

export const resetPasswordSchema = z.object({
  body: z.object({
    email: z.email().trim().toLowerCase(),
    otp: z.string().trim().regex(/^[0-9]{6}$/, 'OTP must be a 6-digit number'),
    newPassword: z.string().min(8, 'Password must be at least 8 characters'),
  }),
});

export const changePasswordSchema = z.object({
  body: z.object({
    oldPassword: z.string().min(1, 'Old password is required'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
  }),
});
