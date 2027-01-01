import { prisma } from './shared/database/prisma';
import { isRedisReady } from './config/redis.config';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Request } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { swaggerSpec } from './config/swagger';
import { adminRoutes } from './modules/admin/admin.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { usersRoutes } from './modules/users/users.routes';
import { projectsRoutes } from './modules/projects/projects.routes';
import { categoriesRoutes } from './modules/categories/categories.routes';
import { donationsRoutes } from './modules/donations/donations.routes';
import { walletRoutes } from './modules/wallet/wallet.routes';
import { paymentsRoutes } from './modules/payments/payments.routes';
import { newsRoutes } from './modules/news/news.routes';
import { faqRoutes } from './modules/faq/faq.routes';
import { liveStreamsRoutes } from './modules/live-streams/live-streams.routes';
import { subscriberRoutes } from './modules/subscribers/subscribers.routes';
import { ratingsRoutes } from './modules/ratings/ratings.routes';
import { settingsRoutes } from './modules/settings/settings.routes';
import { requestLoggerMiddleware } from './shared/middlewares/request-logger.middleware';
import { localeMiddleware } from './shared/middlewares/locale.middleware';
import { visitorIdentityMiddleware } from './shared/middlewares/visitor-identity.middleware';
import { globalRateLimiter } from './shared/middlewares/rate-limiter.middleware';
import { errorMiddleware } from './shared/errors/error.middleware';

export const app = express();

const allowedOrigins = env.ALLOWED_ORIGINS.length > 0
  ? env.ALLOWED_ORIGINS
  : ['http://localhost:3000', 'http://127.0.0.1:3000'];

app.set('trust proxy', 1);
app.use(helmet());
app.use(requestLoggerMiddleware);
const browserCors = cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }

    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
});

app.use((req, res, next) => {
  const isOriginlessWebhook =
    !req.headers.origin &&
    [
      '/health',
      '/ready',
      `${env.API_PREFIX}/payments/webhook`,
      `${env.API_PREFIX}/donations/webhook`,
    ].includes(req.path);

  if (isOriginlessWebhook) {
    next();
    return;
  }

  browserCors(req, res, next);
});
app.use(
  express.json({
    verify(req, _res, buffer) {
      const request = req as Request;

      if (
        request.path === `${env.API_PREFIX}/payments/webhook` ||
        request.path === `${env.API_PREFIX}/donations/webhook`
      ) {
        request.rawBody = Buffer.from(buffer);
      }
    },
  }),
);
app.get('/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ success: true, message: 'Backend is healthy' });
});

// Liveness is independent of all external services. Readiness requires
// Mongo, while a cache outage only degrades optional features.
let firstProbe = true;
app.get('/ready', async (_req, res) => {
  const initial = firstProbe;
  firstProbe = false;
  const start = performance.now();
  res.setHeader('Cache-Control', 'no-store');
  let timer: NodeJS.Timeout | undefined;
  let mongo = false;
  try {
    const result = await Promise.race([
      prisma.$runCommandRaw({ ping: 1 }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error()), 1500); }),
    ]);
    mongo = result.ok === 1;
  } catch {
    mongo = false;
  } finally {
    clearTimeout(timer);
  }
  // Includes connection setup if the Prisma client was idle. A first probe
  // does not imply a cold process. Do not expose database addresses or errors.
  res.setHeader('Server-Timing', `mongo;dur=${(performance.now() - start).toFixed(1)};desc="${initial ? 'initial probe' : 'repeat probe'}"`);
  res.status(mongo ? 200 : 503).json({ success: mongo, mongo, redis: isRedisReady() });
});

app.use(cookieParser());

// Resolves the validated content locale for every request (query -> header ->
// Accept-Language -> Arabic default). Public localized responses use `req.locale`.
app.use(localeMiddleware);
// The only consumer of guest identity is the ratings module. Avoid creating
// a new visitor for anonymous list fetches and server-side prerendering.
app.use(`${env.API_PREFIX}/ratings`, visitorIdentityMiddleware);
// Auth routes are exempt here and guarded by their own dedicated limiters
// (loginLimiter / registerLimiter / otpLimiter) inside authRoutes.
app.use((req, res, next) => {
  if (req.path.startsWith(`${env.API_PREFIX}/auth`)) {
    next();
    return;
  }

  // Applies two independent budgets: a generous one for safe reads and a strict
  // one for mutations. Each limiter only counts the methods it owns, so public
  // browsing can never consume (or exhaust) the mutation budget.
  globalRateLimiter(req, res, next);
});

if (env.NODE_ENV !== 'production') {
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
  app.get('/api-docs-json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(swaggerSpec);
  });
}

app.use(`${env.API_PREFIX}/admin`, adminRoutes);
app.use(`${env.API_PREFIX}/auth`, authRoutes);
app.use(`${env.API_PREFIX}/users`, usersRoutes);
app.use(`${env.API_PREFIX}/categories`, categoriesRoutes);
app.use(`${env.API_PREFIX}/projects`, projectsRoutes);
app.use(`${env.API_PREFIX}/donations`, donationsRoutes);
app.use(`${env.API_PREFIX}/payments`, paymentsRoutes);
app.use(`${env.API_PREFIX}/wallets`, walletRoutes);
app.use(`${env.API_PREFIX}/news`, newsRoutes);
app.use(`${env.API_PREFIX}/faqs`, faqRoutes);
app.use(`${env.API_PREFIX}/live-streams`, liveStreamsRoutes);
app.use(`${env.API_PREFIX}/subscribers`, subscriberRoutes);
app.use(`${env.API_PREFIX}/ratings`, ratingsRoutes);
app.use(`${env.API_PREFIX}/settings`, settingsRoutes);

app.use((req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' });
});

app.use(errorMiddleware);
