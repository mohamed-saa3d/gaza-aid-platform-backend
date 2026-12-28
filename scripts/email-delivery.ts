// Provider contract tests only. No real address or network destination is allowed.
import assert from 'node:assert/strict';
import { env } from '../src/config/env';
import { emailService } from '../src/shared/services/email.service';

const realFetch = globalThis.fetch;
let assertions = 0;

function check(value: unknown, expected: unknown, label: string) {
  assert.deepEqual(value, expected, label);
  console.log('PASS', ++assertions, label);
}

async function statusFor(makeResponse: () => Promise<Response>) {
  globalThis.fetch = async () => makeResponse();
  try {
    await emailService.sendVerificationEmail('test@example.test', '123456');
    return 200;
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    assert.equal(status, 502);
    return status;
  }
}

async function run() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(env.RESEND_API_KEY, 'isolated-test');

  try {
    check(await statusFor(async () => Response.json({ id: 'provider-accepted' }, { status: 200 })), 200,
      'provider success with id is accepted');
    check(await statusFor(async () => Response.json({ id: undefined }, { status: 200 })), 502,
      '2xx without id is rejected safely');
    check(await statusFor(async () => new Response('{not-json', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })), 502, 'invalid JSON is rejected safely');

    for (const status of [401, 403]) {
      check(await statusFor(async () => Response.json({ message: 'provider rejection' }, { status })), 502,
        `HTTP ${status} is mapped to 502`);
    }
    check(await statusFor(async () => Response.json({ message: 'provider unavailable' }, { status: 503 })), 502,
      'HTTP 503 is mapped to 502');
    check(await statusFor(async () => Response.json({ message: 'provider unavailable' }, { status: 500 })), 502,
      'HTTP 500 is mapped to 502');

    globalThis.fetch = async () => { throw new TypeError('synthetic network failure'); };
    try {
      await emailService.sendVerificationEmail('test@example.test', '123456');
      assert.fail('network error should fail');
    } catch (error) {
      check((error as { statusCode?: number }).statusCode, 502, 'network error is mapped to 502');
    }

    globalThis.fetch = async () => {
      throw new DOMException('synthetic timeout', 'TimeoutError');
    };
    try {
      await emailService.sendVerificationEmail('test@example.test', '123456');
      assert.fail('timeout should fail');
    } catch (error) {
      check((error as { statusCode?: number }).statusCode, 502, 'timeout is mapped to 502');
    }

    const savedKey = env.RESEND_API_KEY;
    env.RESEND_API_KEY = undefined;
    try {
      await emailService.sendVerificationEmail('test@example.test', '123456');
      assert.fail('missing key should fail');
    } catch (error) {
      check((error as { statusCode?: number }).statusCode, 503, 'missing key is rejected safely');
    } finally {
      env.RESEND_API_KEY = savedKey;
    }

    console.log('EMAIL SUMMARY', JSON.stringify({
      assertions,
      realNetworkCalls: 0,
      realAddresses: 0,
    }));
  } finally {
    globalThis.fetch = realFetch;
  }
}

run().catch((error) => {
  console.error('Email delivery contract test failed:', error instanceof Error ? error.message : 'unknown');
  process.exitCode = 1;
});
