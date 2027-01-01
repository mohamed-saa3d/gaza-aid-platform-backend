import { randomUUID } from 'node:crypto';
import redis, { withRedisTimeout } from '../../config/redis.config';

const dirty = new Set<string>();
const versionKey = (name: string) => 'public:v2:version:' + name;
export const invalidations = { failed: 0, completed: 0 };

async function rotate(name: string) {
  dirty.add(name);
  try {
    if (!redis.isReady) throw new Error();
    await withRedisTimeout(redis.set(versionKey(name), randomUUID()));
    dirty.delete(name);
    invalidations.completed++;
  } catch {
    invalidations.failed++;
    console.warn('Cache invalidation deferred', { name });
  }
}

export async function cacheVersion(name: string) {
  if (dirty.has(name)) await rotate(name);
  if (dirty.has(name)) throw new Error('Cache unavailable');
  return await withRedisTimeout(redis.get(versionKey(name))) ?? 'initial';
}

export const redisService = {
  async clearCache(...prefixes: string[]) {
    await Promise.all([...new Set(prefixes)].map(rotate));
  },
  async clearCachePattern(pattern: string) {
    await rotate(pattern.replace(/\*$/, ''));
  },
};

export default redisService;
