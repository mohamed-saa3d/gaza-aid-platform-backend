import type { NextFunction, Request, Response } from 'express';
import { checkAccess } from '../../modules/auth/sessions';
import { AppError } from '../errors/app-error';
import { type AuthTokenPayload, verifyToken } from '../utils/jwt';

declare global {
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
    }
  }
}

const getBearerToken = (authorizationHeader?: string): string | null => {
  if (!authorizationHeader) {
    return null;
  }

  const [scheme, token] = authorizationHeader.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return null;
  }

  return token;
};

type AuthScope = 'user' | 'admin';

const getAccessToken = (req: Request, scope: AuthScope): string | null => {
  const cookieToken = scope === 'admin'
    ? req.cookies?.adminAccessToken ?? null
    : req.cookies?.userAccessToken ?? null;
  const bearerToken = getBearerToken(req.headers.authorization);

  if (cookieToken) {
    if (bearerToken) {
      try {
        const cookiePayload = verifyToken(cookieToken);
        const bearerPayload = verifyToken(bearerToken);

        const sameIdentity =
          cookiePayload.id === bearerPayload.id &&
          cookiePayload.role === bearerPayload.role &&
          cookiePayload.sessionId === bearerPayload.sessionId &&
          (cookiePayload.email ?? null) === (bearerPayload.email ?? null) &&
          Boolean(cookiePayload.isAdmin) === Boolean(bearerPayload.isAdmin);

        if (!sameIdentity) {
          throw new AppError('Token identity mismatch', 401);
        }
      } catch {
        return null;
      }
    }

    return cookieToken;
  }

  return bearerToken;
};

export const authenticateUser = async (
  req: Request, _res: Response, next: NextFunction, scope: AuthScope,
): Promise<void> => {
  const token = getAccessToken(req, scope);
  let claims: AuthTokenPayload;
  try {
    if (!token) throw new Error();
    claims = verifyToken(token);
  } catch {
    return next(new AppError('Unauthorized', 401));
  }
  try {
    await checkAccess(claims, scope === 'admin');
    req.user = claims;
    next();
  } catch (error) {
    next(error);
  }
};

export const requireUser = (req: Request, res: Response, next: NextFunction) =>
  authenticateUser(req, res, next, 'user');

export const requireAuth = requireUser;

export const requireAdmin = (req: Request, res: Response, next: NextFunction) =>
  authenticateUser(req, res, next, 'admin');

export const optionalAuth = async (req: Request, _res: Response, next: NextFunction) => {
  const token = getAccessToken(req, 'user');
  if (token) {
    try {
      const claims = verifyToken(token);
      await checkAccess(claims, false);
      req.user = claims;
    } catch (error) {
      if (!(error instanceof AppError) && !(error instanceof Error && /^(JsonWebTokenError|TokenExpiredError|NotBeforeError)$/.test(error.name))) {
        return next(error);
      }
    }
  }
  next();
};
