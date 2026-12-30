import dotenv from 'dotenv';

dotenv.config();

const toNumber = (value: string | undefined, fallback: number): number => {
  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isNaN(parsed) ? fallback : parsed;
};

const getRequired = (key: string): string => {
  const value = process.env[key];

  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }

  return value;
};

// The provider's sandbox sender delivers only to the account owner.
// Preserve custom senders and keep previews on their own configuration.
const emailFrom = process.env.EMAIL_FROM?.trim() || 'onboarding@resend.dev';
const useProjectSender = process.env.VERCEL_ENV === 'production' &&
  (/@resend\.dev>?$/i.test(emailFrom) || emailFrom === 'Gaza Aid <noreply@alquds.abrdns.com>');

export const env = {
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  PORT: toNumber(process.env.PORT, 3000),
  API_PREFIX: process.env.API_PREFIX ?? '/api/v1',
  DATABASE_URL: process.env.DATABASE_URL,
  JWT_SECRET: getRequired('JWT_SECRET'),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? '15m',
  JWT_REFRESH_SECRET: getRequired('JWT_REFRESH_SECRET'),
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  WEBHOOK_SIGNATURE_SECRET: getRequired('WEBHOOK_SIGNATURE_SECRET'),
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  EMAIL_FROM: emailFrom,
  VERIFICATION_FROM: useProjectSender ? 'Quds Relief Foundation <noreply@alquds.abrdns.com>' : emailFrom,
  FRONTEND_URL: process.env.FRONTEND_URL,
  ADMIN_PANEL_URL: process.env.ADMIN_PANEL_URL,
  ALLOWED_ORIGINS: (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  RATE_LIMIT_WINDOW_MS: toNumber(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
  // Budget for state-changing requests (POST/PUT/PATCH/DELETE) per IP per route group.
  RATE_LIMIT_MAX_REQUESTS: toNumber(process.env.RATE_LIMIT_MAX_REQUESTS, 100),
  // Separate, far more generous budget for public GET/HEAD/OPTIONS traffic.
  // Loading a single public page legitimately fires several GETs (settings,
  // categories, projects, ...), so reads must never share the write budget.
  RATE_LIMIT_MAX_READ_REQUESTS: toNumber(process.env.RATE_LIMIT_MAX_READ_REQUESTS, 600),
};
