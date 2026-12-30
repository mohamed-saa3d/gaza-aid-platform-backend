// Disposable loopback Mongo replica set and isolated Redis only. Never sends mail.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID, createHmac } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { Request, Response, NextFunction } from 'express';

async function run() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.match(
    process.env.DATABASE_URL ?? '',
    /^mongodb:\/\/127\.0\.0\.1:\d+\/gaza_auth_test\?replicaSet=rs0$/,
  );
  assert.match(process.env.REDIS_URL ?? '', /^redis:\/\/127\.0\.0\.1:\d+$/);
  const offline = process.argv.includes('--without-redis');
  if (offline) process.env.REDIS_URL = 'redis://127.0.0.1:1';
  process.env.API_PREFIX = '/api/v1';
  process.env.RESEND_API_KEY = 'isolated-test';
  const { app } = await import('../src/app.js');
  const { prisma } = await import('../src/shared/database/prisma.js');
  const { redisClient } = await import('../src/config/redis.config.js');
  const { emailService } = await import('../src/shared/services/email.service.js');
  if (offline) {
    assert.equal(redisClient.isReady, false);
  } else if (!redisClient.isReady) {
    await once(redisClient, 'ready');
  }
  const originalSend = emailService.sendVerificationEmail;
  const mail = new Map<string, string>();
  const deliveries: Array<{ to: string; otp: string; purpose: 'verify' | 'reset' }> = [];
  const capture = async (to: string, otp: string, purpose: 'verify' | 'reset' = 'verify') => {
    assert.match(otp, /^\d{6}$/);
    mail.set(to, otp);
    deliveries.push({ to, otp, purpose });
  };
  emailService.sendVerificationEmail = capture;
  emailService.sendPasswordResetEmail = (to, otp) => capture(to, otp, 'reset');
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const root = 'http://127.0.0.1:' + addr.port + '/api/v1';
  let checks = 0;
  const check = (value: unknown, expected: unknown, label: string) => {
    assert.deepEqual(value, expected, label);
    console.log('PASS', ++checks, label);
  };
  async function request(path: string, body?: object, cookie = '', client = 1,
    options: { method?: string; bearer?: string } = {}) {
    const res = await fetch(root + path, {
      method: options.method ?? (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', cookie, 'X-Forwarded-For': '192.0.2.' + client,
        ...(options.bearer ? { authorization: 'Bearer ' + options.bearer } : {}) },
      body: body && JSON.stringify(body),
    });
    const cookies = res.headers
      .getSetCookie()
      .map((x) => x.split(';')[0])
      .join('; ');
    const json = await res.json() as { data?: Record<string, unknown> | Record<string, unknown>[] };
    return { status: res.status, cookies, json };
  }
  const email = randomUUID() + '@example.test';
  const second = randomUUID() + '@example.test';
  const password = randomUUID();
  const credentials = { email, password };
  if (process.argv.includes('--otp')) {
    const { runRegistrationOtp } = await import('./registration-otp.js');
    const result = await runRegistrationOtp({ prisma, request, mail, deliveries, capture,
      originalSend, emailService, root, offline, password, isRedisReady: () => redisClient.isReady });
    server.close();
    await prisma.$disconnect();
    if (result.failed) throw new Error('OTP acceptance scenarios failed; see sanitized OTP summary');
    return;
  }
  if (process.argv.includes('--access')) {
    const { requireUser, requireProfile, requireAdmin, optionalAuth, getAccessToken } =
      await import('../src/shared/middlewares/auth.middleware.js');
    const { signToken, verifyToken } = await import('../src/shared/utils/jwt.js');
    const { startSession } = await import('../src/modules/auth/sessions.js');
    const { errorMiddleware } = await import('../src/shared/errors/error.middleware.js');
    const hash = await bcrypt.hash(password, 10);
    const a = await prisma.user.create({ data: { email, password: hash, name: 'Donor A', isEmailVerified: true } });
    const b = await prisma.user.create({ data: { email: second, password: hash, name: 'Donor B', isEmailVerified: true } });
    const admin = await prisma.admin.create({ data: {
      email: randomUUID() + '@example.test', passwordHash: hash, name: 'Test admin',
    } });
    const donor = await request('/auth/login', credentials);
    const manager = await request('/admin/login', { email: admin.email, password });
    check([donor.status, manager.status], [200, 200], 'access fixture logins');
    const both = donor.cookies + '; ' + manager.cookies;
    const access = (cookies: string, scope: string) =>
      cookies.split('; ').find(x => x.startsWith(scope + 'AccessToken='))!.split('=').slice(1).join('=');
    const userToken = access(donor.cookies, 'user');
    const adminToken = access(manager.cookies, 'admin');
    const identityClaims = (token: string) => {
      const { id, role, email, sessionId, isAdmin } = verifyToken(token);
      return { id, role, email, sessionId, isAdmin };
    };
    const safe = (value: unknown): boolean => value === null || typeof value !== 'object' ||
      Object.entries(value).every(([key, item]) => !/password|hash|token|secret/i.test(key) && safe(item));
    const identity = (result: Awaited<ReturnType<typeof request>>, id: string, label: string) => {
      check(result.status, 200, label + ' status');
      check((result.json.data as Record<string, unknown>)?.id, id, label + ' identity');
      check(safe(result.json), true, label + ' safe fields');
    };
    const scenario = async (id: string, action: () => Promise<void>) => {
      const before = checks;
      await action();
      console.log('SCENARIO', id, 'PASS', checks - before, 'assertions');
    };
    await scenario('T01', async () => {
      for (const path of ['/users/profile', '/admin/profile']) {
        const result = await request(path);
        check(result.status, 401, 'guest ' + path);
        check(result.json.data, undefined, 'no account in rejection');
      }
    });
    await scenario('T02', async () => {
      identity(await request('/users/profile', undefined, donor.cookies), a.id, 'donor profile');
      identity(await request('/admin/profile', undefined, manager.cookies), admin.id, 'admin profile');
    });
    await scenario('T03', async () => {
      for (const [path, cookie] of [['/users/profile', manager.cookies], ['/admin/profile', donor.cookies]]) {
        const result = await request(path, undefined, cookie);
        check(result.status, 401, 'other scope rejected');
        check(result.json.data, undefined, 'other scope has no account data');
      }
      check((await request('/admin/profile', undefined, '', 1, { bearer: userToken })).status, 401, 'donor Bearer cannot enter admin');
      check((await request('/users/profile', undefined, '', 1, { bearer: adminToken })).status, 401, 'admin Bearer cannot enter user');
    });
    await scenario('T04', async () => {
      for (let repeat = 0; repeat < 2; repeat++) {
        identity(await request('/users/profile', undefined, both), a.id, 'both cookies user');
        identity(await request('/admin/profile', undefined, both), admin.id, 'both cookies admin');
      }
    });
    await scenario('T05', async () => {
      // Independent session pairs: reuses the login/request fixtures, no rotation re-test here.
      for (const endAdmin of [true, false]) {
        const u = await request('/auth/login', credentials, '', endAdmin ? 101 : 102);
        const m = await request('/admin/login', { email: admin.email, password }, '', endAdmin ? 103 : 104);
        check([u.status, m.status], [200, 200], 'independent pair logins');
        const cookies = u.cookies + '; ' + m.cookies;
        const logout = await request(endAdmin ? '/admin/logout' : '/auth/user/logout', {}, cookies);
        check(logout.status, 200, 'scoped logout');
        check(logout.cookies.includes(endAdmin ? 'userAccessToken=' : 'adminAccessToken='), false, 'other scope cookie not cleared');
        identity(await request(endAdmin ? '/users/profile' : '/admin/profile', undefined, cookies),
          endAdmin ? a.id : admin.id, 'surviving scope');
      }
      for (const path of ['/admin/logout', '/auth/user/logout']) {
        check((await request(path, {})).status, 200, 'logout without session remains idempotent');
      }
    });
    await scenario('T06', async () => {
      const claims = identityClaims(userToken);
      const jwt = (await import('jsonwebtoken')).default;
      const expired = jwt.sign({ ...claims, exp: 1 }, process.env.JWT_SECRET!, { audience: 'gaza-access' });
      check((await request('/users/profile', undefined, '', 1, { bearer: expired })).status, 401, 'expired access');
      const stale = await startSession(a);
      const staleClaims = verifyToken(stale.accessToken);
      await prisma.refreshSession.update({ where: { id: staleClaims.sessionId }, data: { expiresAt: new Date(0) } });
      check((await request('/users/profile', undefined, '', 1, { bearer: stale.accessToken })).status, 401, 'expired stored session');
      const otherSession = await startSession(b);
      const wrongOwner = signToken({ ...claims, sessionId: verifyToken(otherSession.accessToken).sessionId });
      check((await request('/users/profile', undefined, '', 1, { bearer: wrongOwner })).status, 401, 'session belongs to another donor');
      const missing = await prisma.user.create({ data: { email: randomUUID() + '@example.test', password: hash, name: 'Disposable', isEmailVerified: true } });
      const removed = await startSession(missing);
      await prisma.user.delete({ where: { id: missing.id } });
      check((await request('/users/profile', undefined, '', 1, { bearer: removed.accessToken })).status, 401, 'removed principal');
      await prisma.user.update({ where: { id: a.id }, data: { isEmailVerified: false } });
      check((await request('/users/profile', undefined, donor.cookies)).status, 401, 'unverified principal');
      await prisma.user.update({ where: { id: a.id }, data: { isEmailVerified: true } });
      // Revoked/deleted/disabled cases are asserted by the existing normal and --sessions runs.
    });
    await scenario('T07', async () => {
      const beforeB = await prisma.user.findUniqueOrThrow({ where: { id: b.id } });
      identity(await request('/users/profile?userId=' + b.id, undefined, donor.cookies), a.id, 'query cannot choose donor B');
      const updated = await request('/users/profile', { name: 'Donor A updated', userId: b.id, id: b.id }, donor.cookies, 1, { method: 'PATCH' });
      identity(updated, a.id, 'profile update owner');
      check((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).name, 'Donor A updated', 'A changed in database');
      check(isDeepStrictEqual(await prisma.user.findUniqueOrThrow({ where: { id: b.id } }), beforeB), true, 'B unchanged in database');
    });
    await scenario('T08', async () => {
      check((await request('/users/admin/all')).status, 401, 'guest user listing denied');
      check((await request('/users/admin/all', undefined, donor.cookies)).status, 401, 'donor user listing denied');
      const result = await request('/users/admin/all', undefined, manager.cookies);
      check(result.status, 200, 'admin user listing');
      check(Array.isArray(result.json.data) && result.json.data.some(u => u.id === a.id), true, 'admin sees fixture');
      check(safe(result.json), true, 'user listing safe fields');
    });
    await scenario('T09', async () => {
      const expected = new Map<string, 'user' | 'admin'>();
      const user = ['POST /auth/change-password', 'GET /users/profile', 'PATCH /users/profile', 'PATCH /users/me/avatar',
        'POST /users/change-password', 'DELETE /users/account', 'GET /users/me/donations', 'GET /wallets/me',
        'GET /wallets/me/transactions', 'POST /wallets/me/deposit', 'POST /wallets/me/withdraw', 'POST /payments/checkout'];
      const managers = ['GET /admin/profile', 'GET /users/admin/all', 'GET /donations', 'GET /ratings',
        'GET /subscribers', 'POST /subscribers/broadcast', 'PUT /settings'];
      for (const module of ['projects', 'categories', 'news', 'faqs', 'live-streams']) {
        managers.push('POST /' + module, 'PUT /' + module + '/:id', 'DELETE /' + module + '/:id');
      }
      user.forEach(key => expected.set(key, 'user'));
      managers.forEach(key => expected.set(key, 'admin'));
      const source = readFileSync('src/app.ts', 'utf8');
      const seen = new Set<string>();
      for (const [, mount, routerName] of source.matchAll(/^app\.use\(`\$\{env\.API_PREFIX\}([^`]+)`,\s*(\w+)\);/gm)) {
        const importPath = [...source.matchAll(/import \{ (\w+) \} from '([^']+\.routes)';/g)]
          .find(([, name]) => name === routerName)![2];
        const router = (await import('../src/' + importPath.replace(/^\.\//, '') + '.js'))[routerName];
        for (const layer of router.stack) {
          const route = layer.route;
          if (!route) continue;
          for (const method of Object.keys(route.methods)) {
            const path = mount + route.path.replace(/\/$/, '');
            const key = method.toUpperCase() + ' ' + path;
            const scope = expected.get(key);
            if (!scope) continue;
            seen.add(key);
            const guard = key === 'GET /users/profile' ? requireProfile : scope === 'user' ? requireUser : requireAdmin;
            check(route.stack[0].handle === guard, true, key + ' guard first');
            for (const cookie of ['', scope === 'user' ? manager.cookies : donor.cookies]) {
              const result = await request(path.replace(':id', a.id), method === 'get' ? undefined : {}, cookie, 110,
                { method: method.toUpperCase() });
              check(result.status, 401, key + ' rejects before validation/upload/business');
            }
          }
        }
      }
      check([...seen].sort(), [...expected.keys()].sort(), 'all 34 protected operations covered');
    });
    const invoke = async (guard: typeof optionalAuth, cookie: string, bearer?: string) => {
      const req = { cookies: Object.fromEntries(cookie.split('; ').filter(Boolean).map(x => x.split('='))),
        headers: { authorization: bearer ? 'Bearer ' + bearer : undefined } } as Request;
      let failure: unknown;
      let called = 0;
      await guard(req, {} as Response, (error?: unknown) => { failure = error; called++; });
      check(called, 1, 'identity middleware calls next once');
      return { req, failure };
    };
    await scenario('T10', async () => {
      const viewers: Array<[string, string | undefined]> = [
        ['', undefined], [donor.cookies, a.id], [manager.cookies, undefined], ['userAccessToken=invalid', undefined],
      ];
      for (const [cookie, id] of viewers) {
        const result = await invoke(optionalAuth, cookie);
        check(result.req.user?.id, id, 'optional donor or guest identity');
        check(result.failure, undefined, 'optional identity accepted');
      }
    });
    await scenario('T11', async () => {
      for (const [path, cookie, token, id] of [
        ['/users/profile', donor.cookies, userToken, a.id], ['/admin/profile', manager.cookies, adminToken, admin.id],
      ]) {
        identity(await request(path, undefined, '', 1, { bearer: token }), id, 'Bearer only');
        identity(await request(path, undefined, cookie, 1, { bearer: token }), id, 'matching Cookie and Bearer');
      }
      // Cookie-only is T02. Isolated token selection must reject any conflicting identity field.
      const claims = identityClaims(userToken);
      for (const patch of [{ id: b.id }, { sessionId: randomUUID() }, { email: b.email }, { role: 'ADMIN' }, { isAdmin: true }]) {
        const req = { cookies: { userAccessToken: userToken }, headers: { authorization: 'Bearer ' + signToken({ ...claims, ...patch }) } } as unknown as Request;
        check(getAccessToken(req, 'user') === null, true, 'conflicting identity rejected');
      }
      check((await request('/users/profile', undefined, donor.cookies, 1, { bearer: adminToken })).status, 401, 'conflicting credentials HTTP rejection');
    });
    await scenario('T12', async () => {
      const originalFind = prisma.user.findUnique;
      const originalEnv = process.env.NODE_ENV;
      try {
        prisma.user.findUnique = (() => { throw new Error('Synthetic dependency failure'); }) as typeof originalFind;
        for (const guard of [requireUser, requireProfile, optionalAuth]) {
          const result = await invoke(guard, donor.cookies);
          check(result.req.user, undefined, 'dependency failure attaches no identity');
          check(result.failure instanceof Error, true, 'dependency failure propagates');
          let status: number | undefined;
          let payload: unknown;
          const res = { status(code: number) { status = code; return this; }, json(body: unknown) { payload = body; } };
          process.env.NODE_ENV = 'production';
          errorMiddleware(result.failure, result.req, res as Response, (() => {}) as NextFunction);
          check(status, 500, 'real error handler returns 500');
          check(payload, { success: false, message: 'Internal server error' }, 'production error response hides internal details');
        }
      } finally {
        prisma.user.findUnique = originalFind;
        process.env.NODE_ENV = originalEnv;
      }
    });
    console.log('TOTAL', checks, 'ACCESS scenarios 12');
    server.close();
    await prisma.$disconnect();
    return;
  }
  // Copy this same runner to the pinned baseline to compare HTTP behaviour.
  if (process.argv.includes('--sessions')) {
    const passwordHash = await bcrypt.hash(password, 12);
    await prisma.user.create({
      data: { email, password: passwordHash, name: 'Test donor', isEmailVerified: true },
    });
    const admin = { email: second, password };
    const record = await prisma.admin.create({ data: { email: second, passwordHash, name: 'Test admin' } });
    const post = async (path: string, body: object, cookies = '') => {
      const result = await request(path, body, cookies);
      assert.equal(result.status, 200, path);
      return result.cookies;
    };
    const donor = await post('/auth/login', credentials);
    const otherDevice = await post('/auth/login', credentials);
    check((await request('/users/profile', undefined, donor)).status, 200, 'reload with cookies alone');
    const renewed = await post('/auth/user/refresh', {}, donor);
    await post('/auth/user/logout', {}, renewed);
    check((await request('/users/profile', undefined, otherDevice)).status, 200, 'second device survives logout');
    await post('/auth/user/logout', {}, otherDevice);
    const manager = await post('/admin/login', admin);
    const rotated = await post('/admin/refresh', {}, manager);
    await post('/admin/logout', {}, rotated);
    const statuses = {
      donorAccessAfterRotation: (await request('/users/profile', undefined, donor)).status,
      donorAccessAfterLogout: (await request('/users/profile', undefined, renewed)).status,
      donorRefreshAfterLogout: (await request('/auth/user/refresh', {}, renewed)).status,
      adminRefreshAfterRotation: (await request('/admin/refresh', {}, manager)).status,
      adminAccessAfterLogout: (await request('/admin/profile', undefined, rotated)).status,
      adminRefreshAfterLogout: (await request('/admin/refresh', {}, rotated)).status,
    };
    const active = await post('/admin/login', admin);
    await prisma.admin.update({ where: { id: record.id }, data: { isActive: false } });
    const disabledAdminRefresh = (await request('/admin/refresh', {}, active)).status;
    for (const [label, status] of Object.entries({ ...statuses, disabledAdminRefresh })) {
      check(status, 401, label);
    }
    console.log(
      'SESSION RESULTS',
      JSON.stringify({
        ...statuses,
        disabledAdminRefresh,
      }),
    );
    console.log('TOTAL', checks, 'SESSION cases 9');
    server.close();
    await prisma.$disconnect();
    return;
  }
  const register = (email: string) => request('/auth/register', { name: 'Test account', email, password });
  const verify = (email: string, otp: string, client = 1) =>
    request('/auth/verify-email', { email, otp }, '', client);
  const refresh = (cookies: string) => request('/auth/user/refresh', {}, cookies);
  for (const address of [email, second]) {
    check((await register(address)).status, 201, 'signup accepted');
    check(await prisma.user.count({ where: { email: address } }), 0, 'no user before verification');
    check(
      (await request('/auth/login', { email: address, password })).status,
      401,
      'login before verification denied',
    );
    const otp = mail.get(address)!;
    check((await verify(address, '000000', 2)).status, 400, 'invalid code denied');
    check((await verify(address, otp)).status, 200, 'account verified');
    check((await verify(address, otp)).status, 400, 'verification replay denied');
  }
  const accessOnly = await request('/auth/login', credentials);
  const userAccess = accessOnly.cookies.split('; ').find((x) => x.startsWith('userAccessToken='))!;
  check((await request('/auth/user/logout', {}, userAccess)).status, 200, 'access-only logout');
  check((await refresh(accessOnly.cookies)).status, 401, 'access-only logout cancels refresh');
  const simultaneous = await request('/auth/login', credentials);
  const renewals = await Promise.all([refresh(simultaneous.cookies), refresh(simultaneous.cookies)]);
  check(renewals.map((x) => x.status).sort(), [200, 401], 'one concurrent refresh succeeds');
  const login = await request('/auth/login', credentials);
  check(login.status, 200, 'login after verification');
  check((await request('/users/profile', undefined, login.cookies)).status, 200, 'authenticated profile');
  const rotated = await refresh(login.cookies);
  check(rotated.status, 200, 'refresh success');
  check((await refresh(login.cookies)).status, 401, 'rotated refresh rejected');
  check((await request('/users/profile', undefined, login.cookies)).status, 401, 'old access rejected');
  check((await request('/auth/user/logout', {}, rotated.cookies)).status, 200, 'logout');
  check((await refresh(rotated.cookies)).status, 401, 'refresh after logout denied');
  check((await refresh('userRefreshToken=invalid')).status, 401, 'invalid token returns 401');
  const active = await request('/auth/login', credentials);
  const secondDevice = await request('/auth/login', credentials);
  check((await request('/auth/forgot-password', { email })).status, 200, 'recovery requested');
  const reset = { email, otp: mail.get(email)!, newPassword: randomUUID() };
  check(
    (await request('/auth/reset-password', { ...reset, email: second })).status,
    400,
    'wrong account denied',
  );
  check((await request('/auth/reset-password', reset)).status, 200, 'reset success');
  check((await request('/auth/reset-password', reset)).status, 400, 'reset replay denied');
  check((await refresh(active.cookies)).status, 401, 'reset invalidates session');
  check((await refresh(secondDevice.cookies)).status, 401, 'reset invalidates other devices');
  check((await request('/auth/login', credentials)).status, 401, 'old password rejected');
  let current = reset.newPassword;
  for (const route of ['/auth/change-password', '/users/change-password']) {
    const session = await request('/auth/login', { email, password: current });
    check(session.status, 200, 'new password accepted');
    const replacement = randomUUID();
    check(
      (await request(route, { oldPassword: current, newPassword: replacement }, session.cookies)).status,
      200,
      route,
    );
    check((await refresh(session.cookies)).status, 401, 'password change invalidates session');
    current = replacement;
  }
  const admin = { email: randomUUID() + '@example.test', password: randomUUID() };
  const record = await prisma.admin.create({
    data: {
      email: admin.email,
      name: 'Test admin',
      passwordHash: await bcrypt.hash(admin.password, 10),
    },
  });
  const adminLogin = await request('/admin/login', admin);
  check(adminLogin.status, 200, 'admin login');
  const adminRefresh = (cookie: string) => request('/admin/refresh', {}, cookie);
  const single = await request('/admin/login', admin);
  const adminAccess = single.cookies.split('; ').find((x) => x.startsWith('adminAccessToken='))!;
  check((await request('/admin/logout', {}, adminAccess)).status, 200, 'admin access-only logout');
  check((await adminRefresh(single.cookies)).status, 401, 'admin access-only logout cancels refresh');
  const next = await adminRefresh(adminLogin.cookies);
  check(next.status, 200, 'admin rotation');
  check((await adminRefresh(adminLogin.cookies)).status, 401, 'old admin refresh rejected');
  check((await request('/admin/logout', {}, next.cookies)).status, 200, 'admin logout');
  check((await adminRefresh(next.cookies)).status, 401, 'admin logout invalidates refresh');
  const other = await request('/admin/login', admin);
  await prisma.admin.update({ where: { id: record.id }, data: { isActive: false } });
  check((await adminRefresh(other.cookies)).status, 401, 'disabled admin refresh denied');
  check(
    (await request('/admin/profile', undefined, other.cookies)).status,
    401,
    'disabled admin access denied',
  );
  const { seedAdmin } = await import('../src/bootstrap/admin.bootstrap.js');
  process.env.ADMIN_EMAIL = admin.email;
  process.env.ADMIN_PASSWORD = randomUUID();
  await seedAdmin();
  const afterSeed = await prisma.admin.findUniqueOrThrow({ where: { id: record.id } });
  check(afterSeed.isActive, false, 'bootstrap preserves disabled state');
  check(await bcrypt.compare(admin.password, afterSeed.passwordHash), true, 'bootstrap preserves password');
  const target = randomUUID() + '@example.test';
  await register(target);
  check((await request('/auth/resend-otp', { email: target })).status, 429, 'resend cooldown');
  for (let i = 0; i < 5; i++) {
    check(
      (await verify(target, '000000', 10 + i)).status,
      i === 4 ? 429 : 400,
      'challenge attempt ' + (i + 1),
    );
  }
  check((await verify(target, mail.get(target)!, 16)).status, 400, 'exhausted code invalidated');
  for (let i = 0; i < 6; i++) {
    const response = await request('/auth/resend-otp', { email: second }, '', 20);
    check(response.status, i === 5 ? 429 : 200, 'resend IP quota ' + (i + 1));
  }
  check((await verify(second, '000000', 20)).status, 400, 'separate verification budget');
  if (!offline) {
    // Simulate the window closing in the disposable Redis database.
    const bucket = 'rl:write:resend:write:resend:POST:/api/v1/auth:192.0.2.20';
    const window = await redisClient.ttl(bucket);
    check(window > 0 && window <= 120, true, 'resend counter has a two-minute window');
    await redisClient.pExpire(bucket, 0);
    check(
      (await request('/auth/resend-otp', { email: second }, '', 20)).status,
      200,
      'resend budget recovers after expiry',
    );
  }
  const unknown = randomUUID() + '@example.test';
  check(
    (await request('/auth/forgot-password', { email: unknown }, '', 50)).status,
    200,
    'unknown address gets generic response',
  );
  check(mail.has(unknown), false, 'no recovery mail for unknown account');
  check(
    (await request('/auth/forgot-password', { email: unknown }, '', 50)).status,
    429,
    'unknown address shares cooldown policy',
  );
  const keyFor = (email: string) =>
    'otp:verify:' +
    createHmac('sha256', process.env.JWT_REFRESH_SECRET!)
      .update('otp-v2:' + email)
      .digest('hex');
  const pending = randomUUID() + '@example.test';
  check((await register(pending)).status, 201, 'start resend test');
  const key = keyFor(pending);
  const recordBefore = await prisma.otpChallenge.findUniqueOrThrow({ where: { key } });
  check(recordBefore.payload.includes(password), false, 'pending registration excludes raw password');
  check(recordBefore.expiresAt.getTime() - recordBefore.sentAt.getTime(), 900000, 'challenge lifetime');
  const first = mail.get(pending)!;
  await prisma.otpChallenge.update({
    where: { key }, data: { sentAt: new Date(Date.now() - 61000) },
  });
  check((await request('/auth/resend-otp', { email: pending }, '', 21)).status, 200, 'resend after cooldown');
  const replacement = mail.get(pending)!;
  if (first !== replacement) check((await verify(pending, first, 22)).status, 400, 'replaced code rejected');
  const parallel = await Promise.all([verify(pending, replacement, 23), verify(pending, replacement, 24)]);
  check(parallel.map((x) => x.status).sort(), [200, 400], 'exactly one concurrent activation');
  const expiring = randomUUID() + '@example.test';
  await register(expiring);
  await prisma.otpChallenge.update({ where: { key: keyFor(expiring) }, data: { expiresAt: new Date(0) } });
  check((await verify(expiring, mail.get(expiring)!, 25)).status, 400, 'expired code rejected');
  const unavailable = randomUUID() + '@example.test';
  const realFetch = globalThis.fetch;
  try {
    emailService.sendVerificationEmail = originalSend;
    globalThis.fetch = async (url, options) =>
      String(url).startsWith(root)
        ? realFetch(url, options)
        : Response.json({ error: 'Test provider rejection' }, { status: 403 });
    check((await register(unavailable)).status, 502, 'provider rejection surfaced');
    check(await prisma.otpChallenge.count({ where: { key: keyFor(unavailable) } }), 0, 'failed delivery cleared');
  } finally {
    globalThis.fetch = realFetch;
    emailService.sendVerificationEmail = capture;
  }
  const unused = randomUUID() + '@example.test';
  for (let i = 0; i < 11; i++) {
    const result = await request('/auth/login', { email: unused, password }, '', 30 + i);
    check(result.status, i === 10 ? 429 : 401, 'account login quota ' + (i + 1));
  }
  const recovery = await request('/auth/forgot-password', { email: second }, '', 44);
  check(recovery.status, 200, 'start second recovery');
  const oldCode = mail.get(second)!;
  check((await verify(second, oldCode, 45)).status, 400, 'recovery code cannot verify email');
  const existing = await request('/auth/login', { email: second, password }, '', 46);
  const changed = randomUUID();
  check(
    (
      await request(
        '/auth/change-password',
        { oldPassword: password, newPassword: changed },
        existing.cookies,
      )
    ).status,
    200,
    'change while recovery pending',
  );
  check(
    (
      await request(
        '/auth/reset-password',
        { email: second, otp: oldCode, newPassword: randomUUID() },
        '',
        47,
      )
    ).status,
    400,
    'password change invalidates recovery',
  );
  const loggedIn = await request('/auth/login', { email: second, password: changed });
  const crossScope = loggedIn.cookies.replace('userRefreshToken=', 'adminRefreshToken=');
  check((await adminRefresh(crossScope)).status, 401, 'donor session denied in admin scope');
  const deletion = await fetch(root + '/users/account', {
    method: 'DELETE',
    headers: { cookie: loggedIn.cookies },
  });
  check(deletion.status, 200, 'soft delete account');
  check((await refresh(loggedIn.cookies)).status, 401, 'deleted account refresh denied');
  check(
    (await request('/users/profile', undefined, loggedIn.cookies)).status,
    401,
    'deleted account access denied',
  );
  check(
    (await request('/auth/login', { email: second, password: changed })).status,
    401,
    'deleted account login denied',
  );
  const competing = randomUUID() + '@example.test';
  const registrations = await Promise.all([register(competing), register(competing)]);
  check(registrations.map(x => x.status).sort(), [201, 429], 'one request wins simultaneous signup');
  check((await verify(competing, mail.get(competing)!, 55)).status, 200, 'winning registration verifies');
  const indexes = await prisma.$runCommandRaw({ listIndexes: 'OtpChallenge' });
  const cursor = indexes.cursor as { firstBatch: { name: string; expireAfterSeconds?: number }[] };
  check(cursor.firstBatch.find(index => index.name === 'otp_expiry')?.expireAfterSeconds, 0, 'TTL cleanup enabled');
  if (offline) check(redisClient.isReady, false, 'Redis unavailable throughout');
  console.log('TOTAL', checks);
  server.close();
  await prisma.$disconnect();
}

run()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
