import { Router, type RequestHandler } from 'express';
import { requireAdmin } from '../../shared/authorization';
import { validateRequest } from '../../shared/middlewares/validate.middleware';
import { useCache } from '../../shared/middlewares/cache.middleware';
import {
  categoryIdParamSchema,
  categoriesQuerySchema,
  createCategorySchema,
  deleteCategorySchema,
  updateCategorySchema,
} from './categories.validation';
import {
  createCategory,
  deleteCategory,
  getCategories,
  getCategoryById,
  updateCategory,
} from './categories.controller';

// Only explicit, unfiltered, localized public lists may be reused at the edge.
// Keep settings, individual records, errors and viewer-specific responses out.
const publicListCache: RequestHandler = (req, res, next) => {
  if (req.method !== 'GET' || req.headers.authorization || req.headers.cookie ||
      !/^\/\?limit=(?:[1-9]\d?|100)&locale=(ar|en)$/.test(req.url)) return next();
  // This list has no viewer-specific fields. Cookie-bearing requests cannot
  // populate it, but may reuse the same public body. Vercel rejects Vary: Cookie.
  // Keep Origin for CORS and the language keys set by useCache.
  res.vary('Origin');
  const json = res.json.bind(res);
  res.json = body => {
    if (res.statusCode === 200 && body?.success === true && Array.isArray(body.data)
        && !res.hasHeader('Set-Cookie')) {
      // Do not replay another visitor's remaining budget or trace ID.
      for (const name of ['RateLimit-Remaining', 'RateLimit-Reset', 'RateLimit-Limit',
        'RateLimit-Policy', 'RateLimit', 'X-Request-Id']) res.removeHeader(name);
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res.setHeader('Vercel-CDN-Cache-Control', 'public, max-age=15');
    }
    return json(body);
  };
  next();
};

export const categoriesRoutes = Router();

categoriesRoutes.get(
  '/',
  publicListCache,
  useCache('categories', 3600),
  validateRequest(categoriesQuerySchema),
  getCategories,
);
categoriesRoutes.get(
  '/:id',
  useCache('categories', 3600),
  validateRequest(categoryIdParamSchema),
  getCategoryById,
);
categoriesRoutes.post('/', requireAdmin, validateRequest(createCategorySchema), createCategory);
categoriesRoutes.put(
  '/:id',
  requireAdmin,
  validateRequest(categoryIdParamSchema),
  validateRequest(updateCategorySchema),
  updateCategory,
);
categoriesRoutes.delete(
  '/:id',
  requireAdmin,
  validateRequest(deleteCategorySchema),
  deleteCategory,
);
