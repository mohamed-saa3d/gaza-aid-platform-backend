import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { cacheMetrics } from './cache.middleware';
import { invalidations } from '../services/redis.service';

export const requestLoggerMiddleware: RequestHandler = (req, res, next) => {
  const id = randomUUID();
  const start = performance.now();
  res.setHeader('X-Request-Id', id);
  res.once('finish', () => {
    const ms = Math.round(performance.now() - start);
    if (process.env.NODE_ENV === 'development' || res.statusCode >= 500 || ms >= 1000 ||
        process.env.LOG_REQUESTS === 'true') {
      console.info(JSON.stringify({ event: 'http', id, method: req.method,
        route: req.route ? req.baseUrl + req.route.path : 'unmatched',
        status: res.statusCode, ms, cache: cacheMetrics, invalidations }));
    }
  });
  next();
};
