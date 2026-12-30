// Run after build with an isolated local Mongo replica set. No live mail.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:net');

async function run() {
  assert.equal(process.env.NODE_ENV, 'test');
  const mongo = new URL(process.env.DATABASE_URL);
  assert.equal(mongo.protocol, 'mongodb:');
  assert.equal(mongo.hostname, '127.0.0.1');
  assert.match(mongo.pathname, /^\/gaza_\w+_test$/);
  assert.equal(mongo.search, '?replicaSet=rs0');
  // Reserve a loopback port without a Redis server.
  const blocker = createServer(socket => socket.destroy());
  blocker.listen(0, '127.0.0.1');
  await once(blocker, 'listening');
  Object.assign(process.env, {
    REDIS_URL: 'redis://127.0.0.1:' + blocker.address().port,
    RESEND_API_KEY: 'mock-only', EMAIL_FROM: 'sender@example.test',
    JWT_SECRET: randomUUID(), JWT_REFRESH_SECRET: randomUUID(),
    WEBHOOK_SIGNATURE_SECRET: randomUUID(),
  });
  const http = global.fetch;
  const sent = new Map();
  let rejectMail = false;
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    const message = JSON.parse(options.body);
    assert.equal(message.from, 'sender@example.test');
    assert.match(message.html, /15 minutes/);
    if (rejectMail) return Response.json({}, { status: 403 });
    sent.set(message.to[0], message.html.match(/\b\d{6}\b/)[0]);
    return Response.json({ id: randomUUID() });
  };
  const { app } = require('../dist/app');
  const { prisma } = require('../dist/shared/database/prisma');
  const { isRedisReady } = require('../dist/config/redis.config');
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const root = 'http://127.0.0.1:' + server.address().port + '/api/v1/auth/';
  async function post(path, body, expected) {
    const response = await http(root + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
    });
    const result = await response.json();
    console.log('CHECK', path, response.status, response.ok ? 'OK' : result.message);
    assert.equal(response.status, expected);
    return result.data;
  }
  const input = domain => ({ name: 'Test User', email: randomUUID() + '@' + domain, password: randomUUID() });
  assert.equal(await prisma.user.count(), 0);
  assert.equal(isRedisReady(), false);
  const a = input('example.com');
  const b = input('example.org');
  assert.equal((await post('register', a, 201)).redirectTo, '/verify-otp');
  await post('register', b, 201);
  assert.equal(sent.size, 2);
  await post('register', a, 429);
  assert.equal(await prisma.user.count(), 0);
  assert.equal(await prisma.otpChallenge.count(), 2);
  await post('verify-email', { email: a.email, otp: '000000' }, 400);
  assert.equal(await prisma.user.count(), 0);
  for (const { email } of [a, b]) {
    const otp = sent.get(email);
    await post('verify-email', { email, otp }, 200);
    await post('verify-email', { email, otp }, 400);
  }
  await post('login', { email: ' ' + b.email.toUpperCase() + ' ', password: b.password }, 200);
  await post('register', a, 409);
  rejectMail = true;
  await post('register', input('example.net'), 502);
  assert.equal(await prisma.otpChallenge.count(), 0);
  assert.equal(await prisma.user.count(), 2);
  assert.equal(isRedisReady(), false);
  console.log('CHECK PASS');
}
run().then(() => process.exit(0)).catch(error => {
  console.error(error.name, error.stack.split('\n').find(line => line.includes('registration-offline.cjs')));
  process.exit(1);
});
