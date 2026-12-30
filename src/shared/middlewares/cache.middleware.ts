import { cacheVersion } from '../services/redis.service';
import type { RequestHandler } from 'express';
import redis, { withRedisTimeout } from '../../config/redis.config';

export const cacheMetrics = { hits: 0, misses: 0, bypass: 0, writeFailures: 0 };
const flights = new Map<string, Promise<void>>();

export const useCache = (prefix: string, ttl: number): RequestHandler => async (req, res, next) => {
  res.vary('X-Locale').vary('Accept-Language');
  if (!redis.isReady) {
    cacheMetrics.bypass++;
    return next();
  }
  try {
    const key = prefix + ':v2:' + await cacheVersion(prefix) + ':' + req.locale + ':' + req.originalUrl;
    const pending = flights.get(key);
    if (pending) await withRedisTimeout(pending);
    const cached = await withRedisTimeout(redis.get(key));
    if (cached) {
      const body = JSON.parse(cached);
      cacheMetrics.hits++;
      res.json(body);
      return;
    }
    cacheMetrics.misses++;
    if (flights.has(key) || res.destroyed) return next();
    let release!: () => void;
    const flight = new Promise<void>(resolve => { release = resolve; });
    flights.set(key, flight);
    const done = () => {
      if (flights.get(key) === flight) flights.delete(key);
      release();
    };
    let writing = false;
    res.once('close', () => { if (!writing) done(); });
    res.once('finish', () => { if (!writing) done(); });
    const json = res.json.bind(res);
    res.json = body => {
      if (res.statusCode === 200 && body?.success === true && redis.isReady) {
        writing = true;
        void withRedisTimeout(redis.setEx(key, Math.min(ttl, 60), JSON.stringify(body)))
          .catch(() => { cacheMetrics.writeFailures++; }).finally(done);
      } else done();
      return json(body);
    };
  } catch {
    cacheMetrics.bypass++;
  }
  next();
};

export default useCache;
