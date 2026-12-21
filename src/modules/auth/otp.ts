import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { env } from '../../config/env';
import redis, { redisStarted, withRedisTimeout } from '../../config/redis.config';
import { AppError } from '../../shared/errors/app-error';

type Purpose = 'verify' | 'reset';
type Challenge<T> = { id: string; proof: string; data: T; attempts: number; sent: number };

const digest = (input: string) =>
  createHmac('sha256', env.JWT_REFRESH_SECRET).update('otp-v2:' + input).digest('hex');
const key = (purpose: Purpose, email: string) => 'otp:' + purpose + ':' + digest(email);
const invalid = () => new AppError('Invalid or expired code', 400);
const unavailable = () => new AppError('Verification temporarily unavailable', 503);

async function execute<T>(operation: () => Promise<T>): Promise<T> {
  try {
    if (!redis.isReady) await withRedisTimeout(redisStarted);
    if (!redis.isReady) throw unavailable();
    return await withRedisTimeout(operation());
  } catch {
    throw unavailable();
  }
}

export async function pending<T>(purpose: Purpose, email: string): Promise<Challenge<T> | null> {
  const raw = await execute(() => redis.get(key(purpose, email)));
  return raw ? JSON.parse(raw) : null;
}

// A resend must replace the exact challenge read by its caller. A failed
// delivery can only remove its own reservation, never a newer request.
export async function issue<T>(purpose: Purpose, email: string, data: T,
  send: (email: string, code: string) => Promise<void>, previousId?: string) {
  const name = key(purpose, email);
  const code = randomInt(100000, 1000000).toString();
  const id = randomUUID();
  const value: Challenge<T> = {
    id, data, proof: digest([name, id, code].join(':')), attempts: 0, sent: Date.now(),
  };
  const reserved = await execute(() => redis.eval(`
    local raw = redis.call('GET', KEYS[1])
    if raw then
      local prior = cjson.decode(raw)
      if prior.sent + 60000 > tonumber(ARGV[1]) then return 0 end
      if ARGV[2] ~= '' and prior.id ~= ARGV[2] then return 0 end
    elseif ARGV[2] ~= '' then return 0 end
    redis.call('SET', KEYS[1], ARGV[3], 'EX', 900)
    return 1
  `, { keys: [name], arguments: [String(value.sent), previousId ?? '', JSON.stringify(value)] }));
  if (reserved !== 1) throw new AppError('Wait before requesting another code', 429);
  try {
    await send(email, code);
  } catch (error) {
    await execute(() => redis.eval(`
      local raw = redis.call('GET', KEYS[1])
      if raw and cjson.decode(raw).id == ARGV[1] then redis.call('DEL', KEYS[1]) end
      return 1
    `, { keys: [name], arguments: [id] }));
    throw error;
  }
}

export async function consume<T>(purpose: Purpose, email: string, code: string): Promise<T> {
  const name = key(purpose, email);
  const challenge = await pending<T>(purpose, email);
  if (!challenge) throw invalid();
  const proof = digest([name, challenge.id, code].join(':'));
  const result = await execute(() => redis.eval(`
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 0 end
    local current = cjson.decode(raw)
    if current.id ~= ARGV[1] then return 0 end
    if current.proof == ARGV[2] then
      redis.call('DEL', KEYS[1])
      return 1
    end
    current.attempts = current.attempts + 1
    if current.attempts >= 5 then
      redis.call('DEL', KEYS[1])
      return -1
    end
    redis.call('SET', KEYS[1], cjson.encode(current), 'KEEPTTL')
    return 0
  `, { keys: [name], arguments: [challenge.id, proof] }));
  if (result === -1) throw new AppError('Request a new code', 429);
  if (result !== 1) throw invalid();
  return challenge.data;
}
