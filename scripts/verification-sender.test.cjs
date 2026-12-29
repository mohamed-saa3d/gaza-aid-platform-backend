// Run with node --test scripts/verification-sender.test.cjs after build.
// Each case loads the service with fresh settings. No sockets or live mail.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const productionSender = 'Quds Relief Foundation <noreply@alquds.abrdns.com>';
const previousSender = 'Gaza Aid <noreply@alquds.abrdns.com>';
const custom = 'Signup <signup@example.org>';
const sandbox = 'onboarding@resend.dev';
const cases = [
  ['missing sender', 'production', undefined, productionSender],
  ['blank sender', 'production', '  ', productionSender],
  ['sandbox address', 'production', sandbox, productionSender],
  ['sandbox with name', 'production', 'Example <onboarding@RESEND.DEV>', productionSender],
  ['previous project name', 'production', previousSender, productionSender],
  ['preview keeps configured name', 'preview', previousSender, previousSender],
  ['custom sender', 'production', custom, custom],
  ['preview stays isolated', 'preview', sandbox, sandbox],
];

for (const [label, stage, sender, expected] of cases) {
  test(label, async t => {
    t.mock.method(global, 'fetch', async () => Response.json({ id: randomUUID() }));
    Object.assign(process.env, {
      VERCEL_ENV: stage, NODE_ENV: 'production', RESEND_API_KEY: 'mock-only',
      JWT_SECRET: randomUUID(), JWT_REFRESH_SECRET: randomUUID(),
      WEBHOOK_SIGNATURE_SECRET: randomUUID(),
    });
    if (sender === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = sender;
    for (const path of ['../dist/config/env', '../dist/shared/services/email.service']) {
      delete require.cache[require.resolve(path)];
    }
    const { emailService } = require('../dist/shared/services/email.service');
    const recipient = randomUUID() + '@example.net';
    await emailService.sendVerificationEmail(recipient, '123456');
    assert.equal(fetch.mock.callCount(), 1);
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(url, 'https://api.resend.com/emails');
    const message = JSON.parse(options.body);
    assert.equal(message.from, expected);
    assert.deepEqual(message.to, [recipient]);
    assert.match(message.subject, /Quds Relief/);
    assert.ok(!message.subject.includes('123456'));
    assert.match(message.html, /مؤسسة قدس للإغاثة/);
    assert.match(message.html, /Quds Relief Foundation/);
    assert.match(message.html, /15 minutes/);
    assert.match(message.html, /15 دقيقة/);
    assert.match(message.html, /dir="ltr"[^>]*>123456</);
    assert.equal(message.html.match(/123456/g)?.length, 1);
    assert.doesNotMatch(message.html, /<a\b|<img\b|https?:/i);
  });
}
