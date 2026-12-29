import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../shared/database/prisma';
import { AppError } from '../../shared/errors/app-error';

type Purpose = 'verify' | 'reset';
const digest = (input: string) =>
  createHmac('sha256', env.JWT_REFRESH_SECRET).update('otp-v2:' + input).digest('hex');
const key = (purpose: Purpose, email: string) => 'otp:' + purpose + ':' + digest(email);
const invalid = () => new AppError('Invalid or expired code', 400);
const unavailable = () => new AppError('Verification temporarily unavailable', 503);
const busy = () => new AppError('Wait before requesting another code', 429);
const date = (ms: number) => ({ $date: new Date(ms).toISOString() });

async function command(args: Prisma.InputJsonObject) {
  const result = await prisma.$runCommandRaw(args).catch(() => { throw unavailable(); });
  if (result.ok !== 1 || result.writeConcernError) throw unavailable();
  if (Array.isArray(result.writeErrors) && result.writeErrors.length) {
    if ((result.writeErrors[0] as { code: number }).code === 11000) throw busy();
    throw unavailable();
  }
  return result;
}

// Prisma cannot express MongoDB's expireAfterSeconds. Create this index
// once per process against the dedicated collection, retrying on failure.
let ready: Promise<void> | undefined;
async function ensureIndex() {
  ready ??= command({
    createIndexes: 'OtpChallenge',
    indexes: [{ key: { expiresAt: 1 }, name: 'otp_expiry', expireAfterSeconds: 0 }],
  }).then(() => {}).catch(error => {
    ready = undefined;
    throw error;
  });
  await ready;
}

export async function pending<T>(purpose: Purpose, email: string) {
  const record = await prisma.otpChallenge.findUnique({ where: { key: key(purpose, email) } })
    .catch(() => { throw unavailable(); });
  if (!record || record.expiresAt.getTime() <= Date.now() || record.attempts >= 5) return null;
  return { id: record.nonce, proof: record.proof, data: JSON.parse(record.payload) as T };
}

export async function issue<T>(purpose: Purpose, email: string, data: T,
  send: (email: string, code: string) => Promise<void>, previousId?: string) {
  await ensureIndex();
  const name = key(purpose, email);
  const code = randomInt(100000, 1000000).toString();
  const nonce = randomUUID();
  const now = Date.now();
  // A unique _id makes competing upserts fail closed. A resend can
  // replace only the exact unexpired challenge its caller just read.
  const result = await command({
    update: 'OtpChallenge',
    updates: [{
      q: { _id: name, sentAt: { $lte: date(now - 60_000) },
        ...(previousId ? { nonce: previousId, expiresAt: { $gt: date(now) }, attempts: { $lt: 5 } } : {}) },
      u: { $set: {
        nonce, proof: digest([name, nonce, code].join(':')), payload: JSON.stringify(data),
        attempts: 0, sentAt: date(now), expiresAt: date(now + 900_000),
      } },
      upsert: !previousId,
    }],
  });
  if (result.n !== 1) throw busy();
  try {
    await send(email, code);
  } catch (error) {
    await command({ delete: 'OtpChallenge', deletes: [{ q: { _id: name, nonce }, limit: 1 }] });
    throw error;
  }
}

export async function consume<T>(purpose: Purpose, email: string, code: string): Promise<T> {
  const name = key(purpose, email);
  const challenge = await pending<T>(purpose, email);
  if (!challenge) throw invalid();
  const proof = digest([name, challenge.id, code].join(':'));
  const valid = timingSafeEqual(Buffer.from(challenge.proof), Buffer.from(proof));
  // Check time and attempt count again at the atomic write. TTL cleanup
  // may be delayed and two requests may have read the same challenge.
  const result = await command({
    findAndModify: 'OtpChallenge',
    query: { _id: name, nonce: challenge.id, attempts: { $lt: 5 }, expiresAt: { $gt: date(Date.now()) } },
    fields: { attempts: 1 },
    ...(valid ? { remove: true } : { update: { $inc: { attempts: 1 } }, new: true }),
  });
  const updated = result.value as { attempts: number } | null;
  if (!updated) throw invalid();
  if (valid) return challenge.data;
  if (updated.attempts >= 5) throw new AppError('Request a new code', 429);
  throw invalid();
}
