import { cacheVersion } from '../services/redis.service';
import type { RequestHandler } from 'express';
import redis, { withRedisTimeout } from '../../config/redis.config';

export const cacheMetrics = { hits: 0, misses: 0, bypass: 0, writeFailures: 0 };
const flights = new Map<string, Promise<void>>();

export const useCache = (prefix: string, ttl: number): RequestHandler => async (req, res, next) => {
  res.setHeader('X-Origin-Cache', 'BYPASS');
  res.vary('X-Locale').vary('Accept-Language');
  if (!redis.isReady) {
    cacheMetrics.bypass++;
    return next();
  }
  try {
    const key = prefix + ':v2:' + await cacheVersion(prefix) + ':' + req.locale + ':' + req.originalUrl;
    const serve = async () => {
      const cached = await withRedisTimeout(redis.get(key));
      if (!cached) return false;
      const body = JSON.parse(cached);
      cacheMetrics.hits++;
      res.setHeader('X-Origin-Cache', 'HIT');
      res.json(body);
      return true;
    };
    if (await serve()) return;
    // Concurrent GETs may all miss before the first response is ready.
    // Elect the leader synchronously after the lookup and re-read once.
    const pending = flights.get(key);
    if (pending) {
      await withRedisTimeout(pending);
      if (res.destroyed || await serve()) return;
    }
    cacheMetrics.misses++;
    res.setHeader('X-Origin-Cache', 'MISS');
    if (res.destroyed) return;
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
