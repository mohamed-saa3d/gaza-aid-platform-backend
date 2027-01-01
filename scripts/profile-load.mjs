// Fixed local workload only. Never accepts a target URL, token, or account.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';

assert.equal(process.env.NODE_ENV, 'test');
assert.match(process.env.DATABASE_URL ?? '', /^mongodb:\/\/127\.0\.0\.1:\d+\/gaza_auth_test\?replicaSet=rs0$/);
assert.match(process.env.REDIS_URL ?? '', /^redis:\/\/127\.0\.0\.1:\d+$/);
process.env.API_PREFIX = '/api/v1';
// Keep the public read quota out of the throughput experiment. Auth quotas
// are tested separately with the application's normal configuration.
process.env.RATE_LIMIT_MAX_READ_REQUESTS = '1000000';
const host = '127.0.0.1';
const url = port => 'http://' + host + ':' + port + '/api/v1';
const concurrency = 8;
const warmup = process.argv.includes('--quick') ? 80 : 400;
const samples = process.argv.includes('--quick') ? 400 : 4000;
const round = value => Number(value.toFixed(2));

async function listen(server) {
  server.listen(0, host);
  await once(server, 'listening');
  return server.address().port;
}

async function worker() {
  const { app } = await import('../src/app.ts');
  const { redisClient } = await import('../src/config/redis.config.ts');
  if (!redisClient.isReady) await once(redisClient, 'ready');
  const port = await listen(http.createServer(app));
  process.send(port);
  process.on('disconnect', () => process.exit(0));
}

async function measure(proxyPort, count, email) {
  const ms = [];
  let failures = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (let i = 0; i < count / concurrency; i++) {
      const before = performance.now();
      try {
        const res = await fetch(url(proxyPort) + '/users/profile', { signal: AbortSignal.timeout(5000) });
        const body = await res.json();
        if (res.status !== 200 || body.data?.email !== email) failures++;
      } catch {
        failures++;
      }
      ms.push(performance.now() - before);
    }
  }));
  const elapsed = performance.now() - start;
  ms.sort((a, b) => a - b);
  const percentile = p => round(ms[Math.ceil(count * p) - 1]);
  return { count, failures, elapsedMs: round(elapsed), rps: round(count * 1000 / elapsed),
    p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99) };
}

async function trial(workers, credentials) {
  const children = [];
  const distribution = Array(workers).fill(0);
  let next = 0;
  let proxy;
  try {
    const ports = await Promise.all(distribution.map(async () => {
      const child = fork(fileURLToPath(import.meta.url), ['worker'], {
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      });
      children.push(child);
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Worker not ready')), 15000);
        child.once('message', port => { clearTimeout(timeout); resolve(port); });
        child.once('exit', () => { clearTimeout(timeout); reject(new Error('Worker exited')); });
      });
    }));
    const login = await fetch(url(ports[0]) + '/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    assert.equal(login.status, 200);
    const { data } = await login.json();
    assert.ok(data.accessToken);
    // Both configurations pay the same proxy cost. Forward only this fixed
    // route, with an in-memory credential for the fresh local fixture.
    proxy = http.createServer((_request, response) => {
      const index = next++ % workers;
      distribution[index]++;
      const upstream = http.get(url(ports[index]) + '/users/profile', {
        headers: { Authorization: 'Bearer ' + data.accessToken },
        signal: AbortSignal.timeout(4500),
      }, result => {
        response.writeHead(result.statusCode, { 'Content-Type': 'application/json' });
        result.pipe(response);
      });
      upstream.on('error', () => { response.writeHead(502); response.end(); });
    });
    const port = await listen(proxy);
    assert.equal((await measure(port, warmup, credentials.email)).failures, 0, 'Warmup failed');
    distribution.fill(0);
    const metrics = await measure(port, samples, credentials.email);
    return { workers, distribution, ...metrics };
  } finally {
    proxy?.close();
    for (const child of children) child.kill();
    await Promise.all(children.filter(c => c.exitCode === null && !c.signalCode).map(c => once(c, 'exit')));
  }
}

async function run() {
  const { prisma } = await import('../src/shared/database/prisma.ts');
  const credentials = { email: randomUUID() + '@example.test', password: randomUUID() };
  const user = await prisma.user.create({ data: {
    email: credentials.email, name: 'Load fixture', isEmailVerified: true,
    password: await bcrypt.hash(credentials.password, 12),
  } });
  try {
    const trials = [];
    for (const workers of (process.argv.includes('--quick') ? [1, 2, 2, 1] : [1, 2, 2, 1, 1, 2])) {
      trials.push(await trial(workers, credentials));
    }
    console.log('PROFILE_RESULTS ' + JSON.stringify({
      node: process.version, parallelism: availableParallelism(), concurrency, warmup, trials,
    }));
  } finally {
    await prisma.refreshSession.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
}

if (process.argv[2] === 'worker' && process.send) await worker();
else await run();
