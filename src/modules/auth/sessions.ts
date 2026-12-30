import { userSelect } from '../users/users.constants';
import { createHash, randomUUID } from 'node:crypto';
import { AdminRole, Role, type Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma';
import { AppError } from '../../shared/errors/app-error';
import { signRefreshToken, signToken, verifyToken, verifyRefreshToken, type AuthTokenPayload } from '../../shared/utils/jwt';

type Principal = { id: string; email: string; role: Role | AdminRole };
const fingerprint = (token: string) => createHash('sha256').update(token).digest('hex');
const invalid = () => new AppError('Session is invalid or expired', 401);

export async function startSession(principal: Principal, db: Prisma.TransactionClient = prisma,
  familyId: string = randomUUID()) {
  const { id, role, email } = principal;
  const sessionId = randomUUID();
  const claims = { id, role, email, sessionId, isAdmin: role === AdminRole.ADMIN };
  const refreshToken = signRefreshToken(claims);
  const expiresAt = new Date(verifyRefreshToken(refreshToken).exp! * 1000);
  const data = { id: sessionId, tokenHash: fingerprint(refreshToken), expiresAt, revokedAt: null };
  if (claims.isAdmin) {
    await db.adminSession.create({ data: { ...data, adminId: id } });
  } else {
    await db.refreshSession.create({ data: { ...data, userId: id, familyId } });
  }
  return { refreshToken, accessToken: signToken(claims), role };
}

export function matchesScope(payload: AuthTokenPayload, admin: boolean) {
  return !!payload.sessionId && !!payload.id && (admin
    ? payload.role === AdminRole.ADMIN && payload.isAdmin === true
    : payload.role === Role.DONOR && !payload.isAdmin);
}

async function activePrincipal(db: Prisma.TransactionClient, payload: AuthTokenPayload) {
  const where = { id: payload.id };
  if (payload.isAdmin) {
    const admin = await db.admin.findUnique({
      where, select: { id: true, role: true, email: true, isActive: true, deletedAt: true },
    });
    if (!admin?.isActive || admin.deletedAt) throw invalid();
    return admin;
  }
  const user = await db.user.findUnique({
    where, select: { id: true, email: true, role: true, deletedAt: true, isEmailVerified: true },
  });
  if (!user?.isEmailVerified || user.deletedAt) throw invalid();
  return user;
}

async function checkedProfile(id: string) {
  const row = await prisma.user.findUnique({
    where: { id }, select: { ...userSelect, deletedAt: true, isEmailVerified: true },
  });
  if (!row?.isEmailVerified || row.deletedAt) throw invalid();
  const { deletedAt, isEmailVerified, ...profile } = row;
  return profile;
}

async function readSession(db: Prisma.TransactionClient, payload: AuthTokenPayload) {
  const where = { id: payload.sessionId! };
  const session = payload.isAdmin
    ? await db.adminSession.findUnique({ where })
    : await db.refreshSession.findUnique({ where });
  if (!session || session.revokedAt || session.expiresAt <= new Date() ||
      ('adminId' in session ? session.adminId : session.userId) !== payload.id) throw invalid();
  return session;
}

export async function checkAccess(payload: AuthTokenPayload, admin: boolean, profile = false) {
  if (!matchesScope(payload, admin)) throw invalid();
  if (profile && !admin) {
    const [, user] = await Promise.all([readSession(prisma, payload), checkedProfile(payload.id)]);
    return user;
  }
  await Promise.all([readSession(prisma, payload), activePrincipal(prisma, payload)]);
  return undefined;
}

function parseRefresh(token: string, admin: boolean) {
  try {
    const claims = verifyRefreshToken(token);
    if (matchesScope(claims, admin)) return claims;
  } catch {
    // Treat malformed, expired and unrecognized credentials alike.
  }
  throw invalid();
}

async function revoke(db: Prisma.TransactionClient, claims: AuthTokenPayload, token: string) {
  const args = {
    where: { id: claims.sessionId!, tokenHash: fingerprint(token) },
    data: { revokedAt: new Date(), tokenHash: randomUUID() },
  };
  return claims.isAdmin ? db.adminSession.updateMany(args) : db.refreshSession.updateMany(args);
}

export async function endSession(refresh: string | undefined, access: string | null, admin: boolean) {
  if (refresh) {
    let claims: AuthTokenPayload | undefined;
    try { claims = parseRefresh(refresh, admin); } catch { /* Try access-only logout. */ }
    if (claims) {
      await revoke(prisma, claims, refresh);
      return;
    }
  }
  if (!access) return;
  let claims: AuthTokenPayload;
  try { claims = verifyToken(access); } catch { return; }
  if (!matchesScope(claims, admin)) return;
  const data = { revokedAt: new Date(), tokenHash: randomUUID() };
  const id = claims.sessionId!;
  if (admin) {
    await prisma.adminSession.updateMany({ where: { id, adminId: claims.id }, data });
  } else {
    await prisma.refreshSession.updateMany({ where: { id, userId: claims.id }, data });
  }
}

export async function rotateSession(token: string, admin: boolean) {
  const claims = parseRefresh(token, admin);
  try {
    return await prisma.$transaction(async tx => {
      const previous = await readSession(tx, claims);
      const principal = await activePrincipal(tx, claims);
      const result = await revoke(tx, claims, token);
      if (result.count !== 1) throw invalid();
      return startSession(principal, tx, 'familyId' in previous ? previous.familyId : undefined);
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    if ((error as { code?: string }).code === 'P2034') throw invalid();
    throw new AppError('Session store unavailable', 503);
  }
}
