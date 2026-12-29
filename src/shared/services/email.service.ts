import { env } from '../../config/env';
import { AppError } from '../errors/app-error';
import { renderVerificationHtml, renderPasswordResetHtml } from './email/email.templates';

// OTP mail is time-sensitive. Avoid queue retention and a dependency on a
// long-running worker in the serverless API. Acceptance is not inbox delivery.
async function send(to: string, subject: string, html: string) {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    console.warn('[OTP] Sending key not configured');
    throw new AppError('Email service unavailable', 503);
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: env.VERIFICATION_FROM, to: [to], subject, html }),
    });
    const result = await response.json() as { id?: string };
    if (!response.ok || !result.id) {
      console.warn('[OTP] Mail provider declined the request', { status: response.status });
      throw new Error('Delivery failed');
    }
  } catch {
    throw new AppError('Unable to send verification email. Please try again later.', 502);
  }
}

export const emailService = {
  sendVerificationEmail: (to: string, otp: string) =>
    send(to, 'رمز تفعيل حسابك | Quds Relief verification code', renderVerificationHtml(otp)),

  async sendPasswordResetEmail(to: string, otp: string) {
    const { emailQueue, emailQueueEvents } = await import('../../queues/email.queue.js');
    const message = {
      from: env.EMAIL_FROM,
      to,
      subject: 'Your Qaza password reset OTP',
      html: renderPasswordResetHtml(otp),
    };

    const job = await emailQueue.add('password-reset', message);
    await job.waitUntilFinished(emailQueueEvents, 15_000);
  },
};
