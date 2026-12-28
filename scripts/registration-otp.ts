// Step 02 only. Receives the existing runner's loopback request/mail fixtures.
import type { PrismaClient } from '@prisma/client';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { isDeepStrictEqual, inspect } from 'node:util';
import bcrypt from 'bcryptjs';
import { authService } from '../src/modules/auth/auth.service';
import * as otp from '../src/modules/auth/otp';
import { env } from '../src/config/env';
import { AppError } from '../src/shared/errors/app-error';
import type { emailService as MailService } from '../src/shared/services/email.service';

type Result = { status: number; cookies: string; json: unknown };
type Delivery = { to: string; otp: string; purpose: 'verify' | 'reset' };
type Fixtures = {
  prisma: PrismaClient;
  request: (path: string, body?: object, cookie?: string, client?: number,
    options?: { method?: string; bearer?: string }) => Promise<Result>;
  mail: Map<string, string>;
  deliveries: Delivery[];
  capture: (to: string, code: string, purpose?: 'verify' | 'reset') => Promise<void>;
  originalSend: typeof MailService.sendVerificationEmail;
  emailService: typeof MailService;
  root: string;
  offline: boolean;
  password: string;
  isRedisReady: () => boolean;
};
type Json = Record<string, any>;

export async function runRegistrationOtp(f: Fixtures) {
  const { prisma, mail, deliveries, password, capture, emailService } = f;
  const log = console.log.bind(console);
  const output: string[] = [];
  const savedConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    console[level] = (...args: unknown[]) => { output.push(args.map(x => inspect(x)).join(' ')); };
  }
  const realFetch = globalThis.fetch;
  const localFetch: typeof fetch = (input, init) => {
    if (!String(input).startsWith(f.root + '/')) throw new Error('External fetch blocked by OTP test fixture');
    return realFetch(input, init);
  };
  globalThis.fetch = localFetch;
  let assertions = 0, assertionFailures = 0, active = '', scenarios = 0, failed = 0, client = 60;
  const outcomes: Array<{ id: string; passed: boolean; assertions: number; failures: number }> = [];
  const eq = (actual: unknown, expected: unknown, label: string) => {
    assertions++;
    if (!isDeepStrictEqual(actual, expected)) {
      assertionFailures++;
      log('OTP ASSERT FAIL', active, label); // Never serialize actual credentials or stored records.
    }
  };
  const scenario = async (id: string, run: () => Promise<void>) => {
    active = id;
    const before = assertions, failures = assertionFailures;
    let threw = false;
    try { await run(); } catch { threw = true; assertionFailures++; log('OTP FIXTURE/CASE ERROR', id); }
    const passed = !threw && assertionFailures === failures;
    scenarios++; if (!passed) failed++;
    outcomes.push({ id, passed, assertions: assertions - before, failures: assertionFailures - failures });
    log('OTP SCENARIO', id, passed ? 'PASS' : 'FAIL', assertions - before, 'assertions');
  };
  const fresh = () => 'donor.' + randomUUID() + '+otp@example.test';
  const key = (email: string, purpose = 'verify') => 'otp:' + purpose + ':' +
    createHmac('sha256', env.JWT_REFRESH_SECRET).update('otp-v2:' + email).digest('hex');
  const record = (email: string, purpose = 'verify') => prisma.otpChallenge.findUnique({ where: { key: key(email, purpose) } });
  const required = async (email: string, purpose = 'verify') => prisma.otpChallenge.findUniqueOrThrow({ where: { key: key(email, purpose) } });
  const messages = (email: string, purpose = 'verify') => deliveries.filter(x => x.to === email && x.purpose === purpose).length;
  const call = (path: string, body: object) => {
    // Fresh documentation-range IP per call isolates IP quota from per-challenge state.
    client = client === 250 ? 60 : client + 1;
    return f.request('/auth/' + path, body, '', client);
  };
  const register = (email: string, patch: object = {}) => call('register', { name: 'OTP donor', email, password, ...patch });
  const verify = (email: string, code = mail.get(email)!) => call('verify-email', { email, otp: code });
  const resend = (email: string) => call('resend-otp', { email });
  const setup = async (patch: object = {}) => {
    const email = fresh();
    if ((await register(email, patch)).status !== 201) throw new Error('Synthetic registration fixture failed');
    return email;
  };
  const age = (email: string) => prisma.otpChallenge.update({ where: { key: key(email) }, data: { sentAt: new Date(Date.now() - 61_000) } });
  const noSession = async (email: string, result?: Result) => {
    const user = await prisma.user.findUnique({ where: { email } });
    eq(user ? await prisma.refreshSession.count({ where: { userId: user.id } }) : 0, 0, 'no login session');
    if (result) {
      eq(/(?:user|admin)(?:AccessToken|RefreshToken|Role)=/.test(result.cookies), false, 'no login cookies');
      eq(/password|passwordHash|accessToken|refreshToken/.test(JSON.stringify(result.json)), false, 'safe response');
    }
  };
  const statusOf = async (run: () => Promise<unknown>) => {
    try { await run(); return 200; } catch (e) { return e instanceof AppError ? e.statusCode : 500; }
  };
  const atTime = async <T>(time: number, run: () => Promise<T>) => {
    const original = Date.now;
    try { Date.now = () => time; return await run(); } finally { Date.now = original; }
  };
  const createLegacy = async (deletedAt?: Date | null, verified = false) => prisma.user.create({ data: {
    email: fresh(), name: 'Legacy donor', password: await bcrypt.hash(password, 12),
    isEmailVerified: verified, ...(deletedAt !== undefined ? { deletedAt } : {}),
  } });
  try {
    await scenario('O01', async () => {
      const email = fresh();
      const result = await register(email, { image: 'https://example.test/avatar.png', role: 'ADMIN' });
      eq(result.status, 201, 'registration accepted');
      eq((result.json as Json).data?.redirectTo, '/verify-otp', 'verification redirect');
      eq(messages(email), 1, 'one captured delivery');
      eq(await prisma.otpChallenge.count({ where: { key: key(email) } }), 1, 'one pending request');
      eq(await prisma.user.count({ where: { email } }), 0, 'no user before verification');
      await noSession(email, result);
      eq((await call('login', { email, password })).status, 401, 'pending registration cannot log in');
    });
    await scenario('O02', async () => {
      const r = fresh();
      eq((await register('  ' + r.toUpperCase() + '  ')).status, 201, 'register normalizes before validation');
      eq(messages(r), 1, 'register preserves dot and plus identity');
      const s = await setup(); await age(s);
      eq((await resend('  ' + s.toUpperCase() + '  ')).status, 200, 'resend normalizes before validation');
      eq(messages(s), 2, 'resend targets same normalized identity');
      const v = await setup();
      const result = await call('verify-email', { email: '  ' + v.toUpperCase() + '  ', otp: mail.get(v) });
      eq(result.status, 200, 'verify normalizes before validation');
      eq((result.json as Json).data?.user?.email, v, 'verified email retains dot and plus');
    });
    await scenario('O03', async () => {
      const email = await setup(); const before = await required(email), n = deliveries.length;
      for (const patch of [{ name: 'a' }, { password: 'short' }, { email: 'invalid' }]) {
        eq((await register(fresh(), patch)).status, 400, 'invalid registration rejected');
      }
      for (const value of ['12345', 'abcdef', 123456, undefined]) {
        eq((await call('verify-email', { email, otp: value })).status, 400, 'invalid OTP input rejected');
      }
      eq((await call('resend-otp', {})).status, 400, 'resend requires email');
      eq(isDeepStrictEqual(await required(email), before), true, 'validation never mutates challenge');
      eq(deliveries.length, n, 'validation sends no mail');
      eq(await prisma.user.count({ where: { email } }), 0, 'validation creates no account');
    });
    await scenario('O04', async () => {
      const rawPassword = '  ' + password + '  ';
      const email = await setup({ image: 'https://example.test/avatar.png', password: rawPassword });
      const challenge = await required(email), data = JSON.parse(challenge.payload);
      eq(Object.keys(challenge).sort(), ['key','nonce','proof','payload','attempts','sentAt','expiresAt'].sort(), 'stored challenge field allowlist');
      eq(Object.keys(data).sort(), ['name','passwordHash','image'].sort(), 'pending payload field allowlist');
      eq(await bcrypt.compare(rawPassword, data.passwordHash), true, 'stored bcrypt matches unchanged password including spaces');
      eq(bcrypt.getRounds(data.passwordHash), 12, 'bcrypt cost remains 12');
      eq(challenge.payload.includes(password), false, 'no raw password');
      eq(output.some(line => [password, mail.get(email)!, challenge.proof, data.passwordHash].some(s => line.includes(s))), false, 'application output excludes secrets');
    });
    await scenario('O05', async () => {
      const email = await setup({ image: 'https://example.test/avatar.png' });
      const result = await verify(email);
      eq(result.status, 200, 'activation success');
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      eq([user.role, user.isEmailVerified, user.name, user.avatar], ['DONOR', true, 'OTP donor', 'https://example.test/avatar.png'], 'server donor with original data');
      eq(Object.keys((result.json as Json).data.user).sort(), ['id','name','email','avatar','role','createdAt','updatedAt'].sort(), 'safe verification user fields');
      eq(await record(email), null, 'challenge consumed');
      await noSession(email, result);
      eq((await verify(email)).status, 400, 'activation replay denied');
      eq((await call('login', { email, password })).status, 200, 'login is a separate successful operation');
      eq(await prisma.user.count({ where: { email } }), 1, 'exactly one account');
    });
    await scenario('O06', async () => {
      for (const user of [await createLegacy(), await createLegacy(null, true), await createLegacy(new Date())]) {
        const before = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
        eq((await register(user.email, { name: 'Replacement attempt' })).status, 409, 'registered email not replaced');
        eq(isDeepStrictEqual(await prisma.user.findUnique({ where: { id: user.id } }), before), true, 'existing account unchanged');
        if (user.isEmailVerified || user.deletedAt) {
          eq((await resend(user.email)).status, 200, 'ineligible resend generic acknowledgement');
          eq(messages(user.email), 0, 'ineligible resend no message'); eq(await record(user.email), null, 'no challenge');
        }
      }
      const unknown = fresh(); eq((await resend(unknown)).status, 200, 'unknown resend generic');
      eq(messages(unknown), 0, 'unknown no delivery'); eq(await record(unknown), null, 'unknown no pending data');
    });
    await scenario('O07', async () => {
      const email = await setup();
      for (let n = 1; n <= 5; n++) {
        eq((await verify(email, '000000')).status, n === 5 ? 429 : 400, 'challenge attempt status ' + n);
        eq((await required(email)).attempts, n, 'challenge attempt stored ' + n);
      }
      eq((await verify(email)).status, 400, 'correct code rejected after exhaustion');
      eq(await prisma.user.count({ where: { email } }), 0, 'no exhausted activation');
    });
    await scenario('O08', async () => {
      const email = await setup(), c = await required(email);
      eq(c.expiresAt.getTime() - c.sentAt.getTime(), 900_000, 'fifteen minute lifetime');
      const indexes = await prisma.$runCommandRaw({ listIndexes: 'OtpChallenge' }) as Json;
      const index = indexes.cursor.firstBatch.find((x: Json) => x.name === 'otp_expiry');
      eq(index?.key, { expiresAt: 1 }, 'TTL ascending field'); eq(index?.expireAfterSeconds, 0, 'TTL cleanup expiry');
      const expired = new Date(Date.now() - 1);
      await prisma.otpChallenge.update({ where: { key: c.key }, data: { expiresAt: expired } });
      eq((await required(email)).expiresAt.getTime(), expired.getTime(), 'expired fixture exists before verification');
      eq((await verify(email)).status, 400, 'expired record rejected regardless of TTL');
      const boundary = await setup(), b = await required(boundary);
      eq(await atTime(b.expiresAt.getTime(), () => statusOf(() => otp.consume('verify', boundary, mail.get(boundary)!))), 400, 'expiry equality rejected');
      const writeEdge = await setup(), edgeRecord = await required(writeEdge), savedRead = prisma.otpChallenge.findUnique, savedClock = Date.now;
      let now = savedClock(), reachedWriteEdge = false;
      try {
        Date.now = () => now;
        prisma.otpChallenge.findUnique = (async (args: any) => {
          const value = await savedRead.call(prisma.otpChallenge, args);
          if (value && args.where.key === edgeRecord.key) {
            const proof = value.proof;
            Object.defineProperty(value, 'proof', { get() {
              reachedWriteEdge = true; now = edgeRecord.expiresAt.getTime(); return proof;
            } });
          }
          return value;
        }) as typeof savedRead;
        eq(await statusOf(() => otp.consume('verify', writeEdge, mail.get(writeEdge)!)), 400, 'expiry rechecked at atomic write');
      } finally { Date.now = savedClock; prisma.otpChallenge.findUnique = savedRead; }
      eq(reachedWriteEdge, true, 'clock advances only after pending eligibility read');
      eq((await required(writeEdge)).nonce === edgeRecord.nonce, true, 'expired write leaves challenge unconsumed');
      await prisma.otpChallenge.deleteMany({ where: { key: key(email) } });
      eq((await verify(email)).status, 400, 'missing record rejected');
    });
    await scenario('O09', async () => {
      const email = await setup(), before = await required(email);
      eq((await resend(email)).status, 429, 'early resend denied');
      eq(messages(email), 1, 'early resend no delivery');
      eq((await required(email)).nonce === before.nonce, true, 'early resend nonce unchanged');
      await age(email); await verify(email, '000000');
      const result = await resend(email), after = await required(email);
      eq(result.status, 200, 'resend after cooldown'); eq(messages(email), 2, 'one additional delivery');
      eq(after.nonce !== before.nonce, true, 'new nonce'); eq(after.attempts, 0, 'reset challenge attempts');
      eq(after.payload === before.payload, true, 'pending account data preserved');
      eq(after.expiresAt.getTime() - after.sentAt.getTime(), 900_000, 'new full lifetime');
      const edge = await setup(), c = await required(edge);
      eq(await atTime(c.sentAt.getTime() + 59_999, () => statusOf(() => authService.resendVerificationOtp(edge))), 429, 'cooldown just before boundary');
      eq(await atTime(c.sentAt.getTime() + 60_000, () => statusOf(() => authService.resendVerificationOtp(edge))), 200, 'cooldown equality permits issue');
    });
    await scenario('O10', async () => {
      const email = await setup(), old = mail.get(email)!, before = await required(email);
      // No assumption that independently random digit strings differ. Refresh fixture until distinct.
      for (let tries = 0; mail.get(email) === old && tries < 10; tries++) { await age(email); await resend(email); }
      eq(mail.get(email) !== old, true, 'distinct fixture codes obtained without skipping');
      const after = await required(email);
      eq(after.nonce !== before.nonce && after.proof !== before.proof, true, 'replacement version binding changes');
      eq(after.proof === createHmac('sha256', env.JWT_REFRESH_SECRET)
        .update('otp-v2:' + [after.key, after.nonce, mail.get(email)!].join(':')).digest('hex'), true, 'proof binds exact key nonce and code');
      eq((await verify(email, old)).status, 400, 'old code rejected');
      eq((await verify(email)).status, 200, 'replacement code succeeds');
    });
    await scenario('O11', async () => {
      for (const state of ['expired-present','missing','exhausted']) {
        const email = await setup();
        if (state === 'missing') await prisma.otpChallenge.delete({ where: { key: key(email) } });
        else await prisma.otpChallenge.update({ where: { key: key(email) }, data: {
          sentAt: new Date(Date.now() - 61_000), ...(state === 'exhausted' ? { attempts: 5 } : { expiresAt: new Date(Date.now() - 1) }),
        } });
        eq((await resend(email)).status, 200, state + ' generic resend'); eq(messages(email), 1, state + ' no resend delivery');
        eq((await register(email, { name: 'Restarted donor' })).status, 201, state + ' registration restarts');
        eq((await verify(email)).status, 200, state + ' restarted activation');
        eq(await prisma.user.count({ where: { email } }), 1, state + ' one account');
      }
    });
    await scenario('O12', async () => {
      for (const deletedAt of [undefined, null]) {
        const user = await createLegacy(deletedAt);
        eq((await resend(user.email)).status, 200, 'eligible legacy resend');
        eq(JSON.parse((await required(user.email)).payload), { existingId: user.id }, 'legacy request only existing id');
        eq((await verify(user.email)).status, 200, 'legacy activation');
        const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
        eq(after.isEmailVerified, true, 'same account verified'); eq(after.password === user.password, true, 'legacy password unchanged');
        eq(await prisma.user.count({ where: { email: user.email } }), 1, 'no extra legacy account');
      }
    });
    await scenario('O13', async () => {
      // Change the persisted account after the service read, immediately before its update.
      for (const state of ['deleted', 'verified', 'renamed'] as const) {
        const user = await createLegacy();
        eq((await resend(user.email)).status, 200, state + ' issued');
        const original = prisma.user.update;
        let changed: typeof user | undefined;
        try {
          prisma.user.update = (async (args: Parameters<typeof original>[0]) => {
            changed = await original({ where: { id: user.id }, data:
              state === 'deleted' ? { deletedAt: new Date() } :
              state === 'verified' ? { isEmailVerified: true } : { email: fresh() } });
            return original(args);
          }) as unknown as typeof original;
          const response = await verify(user.email);
          eq(response.status, 400, state + ' no longer eligible');
          eq((response.json as Json).data === undefined, true, state + ' no profile returned');
        } finally { prisma.user.update = original; }
        eq(Boolean(changed), true, state + ' interleaving reached');
        eq(isDeepStrictEqual(await prisma.user.findUnique({ where: { id: user.id } }), changed),
          true, state + ' competing update preserved');
        eq(await prisma.refreshSession.count({ where: { userId: user.id } }), 0, state + ' no session');
      }
    });
    await scenario('O14', async () => {
      for (let repeat = 0; repeat < 3; repeat++) {
        const email = fresh();
        const names = ['First pending donor', 'Second pending donor'];
        const results = await Promise.all(names.map(name => register(email, { name })));
        eq(results.map(x => x.status).sort(), [201, 429], 'competing registration one winner ' + repeat);
        eq(messages(email), 1, 'one competing registration delivery');
        const c = await required(email), data = JSON.parse(c.payload);
        eq(data.name, names[results.findIndex(x => x.status === 201)], 'only winning data stored');
        eq(await prisma.otpChallenge.count({ where: { key: c.key } }), 1, 'one pending row');
        await age(email);
        eq((await register(email, { name: 'Updated pending donor' })).status, 201, 'register after cooldown replaces pending data');
        eq(JSON.parse((await required(email)).payload).name, 'Updated pending donor', 'replacement pending data retained');
        eq((await verify(email)).status, 200, 'winning replacement activates');
      }
    });
    await scenario('O15', async () => {
      for (let repeat = 0; repeat < 3; repeat++) {
        const email = await setup(), before = await required(email); await age(email);
        const result = await Promise.all([resend(email), resend(email)]);
        eq(result.map(x => x.status).sort(), [200, 429], 'competing resend one winner ' + repeat);
        eq(messages(email), 2, 'only one replacement delivery');
        const after = await required(email);
        eq(after.nonce !== before.nonce, true, 'winner stored with new nonce');
        eq(after.payload === before.payload, true, 'resend preserves data');
        eq((await verify(email)).status, 200, 'winning resend remains consumable');
      }
    });
    const gate = () => {
      let open!: () => void, mark!: () => void;
      const released = new Promise<void>(resolve => { open = resolve; });
      const entered = new Promise<void>(resolve => { mark = resolve; });
      return { open, mark, released, async reached() {
        let timer: ReturnType<typeof setTimeout>;
        try { await Promise.race([entered, new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Test gate not reached')), 5000);
        })]); } finally { clearTimeout(timer!); }
      } };
    };
    await scenario('O16', async () => {
      for (let repeat = 0; repeat < 3; repeat++) {
        const email = await setup();
        eq((await Promise.all([verify(email), verify(email)])).map(x => x.status).sort(), [200, 400], 'one concurrent activation ' + repeat);
        eq(await prisma.user.count({ where: { email } }), 1, 'concurrent activation one account');
        for (const first of ['verify','resend']) {
          const address = await setup(); await age(address);
          const oldCode = mail.get(address)!, before = await required(address), wait = gate();
          const original = prisma.$runCommandRaw;
          let held: Promise<number> | undefined, triggered = false;
          try {
            prisma.$runCommandRaw = (async (args: any) => {
              const match = first === 'verify'
                ? args.update === 'OtpChallenge' && args.updates[0].q.nonce === before.nonce
                : args.findAndModify === 'OtpChallenge' && args.query.nonce === before.nonce;
              if (match && !triggered) { triggered = true; wait.mark(); await wait.released; }
              return original.call(prisma, args);
            }) as typeof original;
            held = first === 'verify' ? statusOf(() => authService.resendVerificationOtp(address))
              : statusOf(() => authService.verifyEmail(address, oldCode));
            await wait.reached();
            eq(await (first === 'verify' ? statusOf(() => authService.verifyEmail(address, oldCode))
              : statusOf(() => authService.resendVerificationOtp(address))), 200, first + ' deterministic winner');
            wait.open(); eq(await held, first === 'verify' ? 429 : 400, 'stale competing operation fails');
          } finally { wait.open(); if (held) await held; prisma.$runCommandRaw = original; }
          eq(triggered, true, 'controlled ordering hook executed');
          if (first === 'verify') {
            eq(await record(address), null, 'late resend cannot recreate consumed nonce');
            eq(await prisma.user.count({ where: { email: address } }), 1, 'one winner account');
          } else {
            eq((await required(address)).nonce !== before.nonce, true, 'old consumption leaves replacement intact');
            eq((await verify(address)).status, 200, 'replacement can activate');
          }
        }
      }
    });
    await scenario('O17', async () => {
      const a = await setup(); let b = await setup();
      for (let tries = 0; mail.get(a) === mail.get(b) && tries < 10; tries++) b = await setup();
      eq(mail.get(a) !== mail.get(b), true, 'cross-account fixture codes distinct');
      eq((await verify(b, mail.get(a)!)).status, 400, 'A code cannot verify B');
      eq((await verify(a)).status, 200, 'A challenge remains valid');
      const user = await createLegacy(undefined, true);
      await call('forgot-password', { email: user.email });
      const resetCode = mail.get(user.email)!;
      const legacy = await createLegacy();
      eq((await verify(legacy.email, resetCode)).status, 400, 'reset cannot activate another account');
      // Create a verify and a reset challenge for the SAME eligible legacy principal.
      await resend(legacy.email);
      let verifyCode = mail.get(legacy.email)!;
      const resetTarget = { id: legacy.id, version: createHash('sha256').update(legacy.password).digest('hex') };
      await otp.issue('reset', legacy.email, resetTarget,
        (to, code) => capture(to, code, 'reset'));
      let other = mail.get(legacy.email)!;
      // Equal random digits are not distinguishable to clients; obtain a distinct reset fixture.
      for (let tries = 0; other === verifyCode && tries < 10; tries++) {
        await prisma.otpChallenge.delete({ where: { key: key(legacy.email, 'reset') } });
        await otp.issue('reset', legacy.email, resetTarget,
          (to, code) => capture(to, code, 'reset'));
        other = mail.get(legacy.email)!;
      }
      eq(other !== verifyCode, true, 'purpose fixture codes distinct');
      eq((await verify(legacy.email, other)).status, 400, 'reset code cannot consume verify purpose');
      eq((await call('reset-password', { email: legacy.email, otp: verifyCode, newPassword: randomUUID() })).status, 400, 'verify code cannot consume reset purpose');
      eq((await required(legacy.email, 'reset')).attempts, 1, 'reset challenge survives wrong-purpose input');
      eq((await verify(legacy.email, verifyCode)).status, 200, 'proper verify still valid');
      eq((await call('reset-password', { email: legacy.email, otp: other, newPassword: randomUUID() })).status, 200, 'same-account proper reset remains usable');
      eq((await call('reset-password', { email: user.email, otp: resetCode, newPassword: randomUUID() })).status, 200, 'original valid reset remains usable');
    });
    await scenario('O18', async () => {
      for (const stage of ['first','resend']) for (const code of [502,503]) {
        const email = stage === 'resend' ? await setup() : fresh();
        if (stage === 'resend') await age(email);
        const old = mail.get(email), originalKey = env.RESEND_API_KEY, saved = emailService.sendVerificationEmail;
        try {
          emailService.sendVerificationEmail = f.originalSend;
          env.RESEND_API_KEY = code === 503 ? undefined : 'isolated-test';
          globalThis.fetch = (input, init) => String(input) === 'https://api.resend.com/emails'
            ? Promise.resolve(Response.json({ error: 'Synthetic provider rejection' }, { status: 403 })) : localFetch(input, init);
          eq((await (stage === 'first' ? register(email) : resend(email))).status, code, stage + ' delivery failure ' + code);
        } finally { emailService.sendVerificationEmail = saved; env.RESEND_API_KEY = originalKey; globalThis.fetch = localFetch; }
        eq(await record(email), null, 'failed version cleaned up');
        eq(await prisma.user.count({ where: { email } }), 0, 'delivery failure no account');
        if (old) eq((await verify(email, old)).status, 400, 'failed resend does not revive previous code');
        eq((await register(email)).status, 201, 'registration retries after delivery recovers');
        eq((await verify(email)).status, 200, 'retry activation succeeds');
      }
      for (let repeat = 0; repeat < 3; repeat++) {
        const email = fresh(), wait = gate(), saved = emailService.sendVerificationEmail;
        let held: Promise<number> | undefined;
        try {
          emailService.sendVerificationEmail = async () => { wait.mark(); await wait.released; throw new AppError('Synthetic delivery failure', 502); };
          held = statusOf(() => authService.register({ name: 'Cleanup donor', email, password }));
          await wait.reached(); const before = await required(email); await age(email);
          emailService.sendVerificationEmail = saved;
          await otp.issue('verify', email, JSON.parse(before.payload), saved, before.nonce);
          const replacement = await required(email);
          wait.open(); eq(await held, 502, 'late original delivery fails ' + repeat);
          eq((await required(email)).nonce === replacement.nonce, true, 'late cleanup preserves newer version');
          eq((await verify(email)).status, 200, 'newer version remains consumable');
        } finally { wait.open(); if (held) await held; emailService.sendVerificationEmail = saved; }
      }
    });
    await scenario('O19', async () => {
      const email = fresh(), savedRaw = prisma.$runCommandRaw, count = deliveries.length;
      try {
        prisma.$runCommandRaw = (() => Promise.reject(new Error('Synthetic OTP storage outage'))) as typeof savedRaw;
        eq((await register(email)).status, 503, 'OTP command outage is service failure');
      } finally { prisma.$runCommandRaw = savedRaw; }
      eq(deliveries.length, count, 'storage failure sends no mail'); eq(await record(email), null, 'storage failure no challenge');
      const pending = await setup(), originalRead = prisma.otpChallenge.findUnique;
      try {
        prisma.otpChallenge.findUnique = (() => Promise.reject(new Error('Synthetic OTP read outage'))) as typeof originalRead;
        eq((await verify(pending)).status, 503, 'OTP read outage is service failure');
      } finally { prisma.otpChallenge.findUnique = originalRead; }
      eq((await verify(pending)).status, 200, 'read recovery preserves consumable request');
      for (const committed of [false,true]) {
        const address = await setup(), originalCreate = prisma.user.create;
        try {
          prisma.user.create = (async (args: any) => {
            if (committed) await originalCreate.call(prisma.user, args);
            throw new Error('Synthetic account creation failure');
          }) as unknown as typeof originalCreate;
          const result = await verify(address);
          eq(result.status, 500, 'account creation failure actual HTTP 500');
          await noSession(address);
        } finally { prisma.user.create = originalCreate; }
        eq(await record(address), null, 'challenge consumed before separate account operation');
        eq(await prisma.user.count({ where: { email: address } }), committed ? 1 : 0, 'account operation final state');
        eq((await register(address)).status, committed ? 409 : 201, 'restart follows actual stored-account state');
        if (!committed) eq((await verify(address)).status, 200, 'missing account can restart after create failure');
      }
      // A non-P2025 failure during legacy update must remain a 5xx, never generic 400.
      const legacy = await createLegacy(); await resend(legacy.email);
      const originalUpdate = prisma.user.update;
      try {
        prisma.user.update = (() => Promise.reject(new Error('Synthetic account update outage'))) as unknown as typeof originalUpdate;
        eq((await verify(legacy.email)).status, 500, 'legacy infrastructure failure remains 5xx');
      } finally { prisma.user.update = originalUpdate; }
    });
    await scenario('O20', async () => {
      eq(f.isRedisReady(), !f.offline, 'expected Redis availability throughout OTP suite');
      eq(outcomes.length, 19, 'all preceding OTP scenarios actually executed');
    });
  } finally {
    globalThis.fetch = realFetch;
    for (const level of ['log','info','warn','error'] as const) console[level] = savedConsole[level];
  }
  log('OTP SUMMARY', JSON.stringify({ mode: f.offline ? 'without-redis' : 'redis', scenarios, passed: scenarios - failed,
    failed, skipped: 0, assertions, assertionFailures, outcomes }));
  return { failed };
}
