import { type Check, code, intercept, recipient, verifyRequest } from './request';

type Scenario = {
  name: string;
  reply: () => Promise<Response>;
  expected: 'accepted' | 502 | 503;
};

const accepted = async () => Response.json({ id: 'test-id' });
const cases: Scenario[] = [
  { name: 'accepted with id', reply: accepted, expected: 'accepted' },
  { name: 'missing id', reply: async () => Response.json({}), expected: 502 },
  { name: 'empty id', reply: async () => Response.json({ id: '' }), expected: 502 },
  { name: 'malformed JSON', reply: async () => new Response('{'), expected: 502 },
  ...[401, 403, 500, 503].map(status => ({
    name: 'HTTP ' + status,
    reply: async () => Response.json({ message: 'declined' }, { status }),
    expected: 502 as const,
  })),
  ...[401, 403, 500, 503].map(status => ({
    name: 'HTTP ' + status + ' even with id',
    reply: async () => Response.json({ id: 'misleading-id' }, { status }),
    expected: 502 as const,
  })),
  { name: 'network failure', reply: async () => { throw new TypeError(); }, expected: 502 },
  { name: 'timeout', reply: async () => { throw new DOMException('', 'TimeoutError'); }, expected: 502 },
  { name: 'missing key', reply: accepted, expected: 503 },
];

type Send = (to: string, otp: string) => Promise<void>;

export async function runScenarios(env: { RESEND_API_KEY: string | undefined }, send: Send) {
  const savedKey = env.RESEND_API_KEY;
  let assertions = 0;
  const check: Check = (condition, label) => {
    if (!condition) {
      console.error('Failed check:', label);
      throw new Error('Email contract mismatch');
    }
    assertions++;
  };
  check(savedKey === 'isolated-test', 'synthetic key');
  let intercepted = 0;
  let passed = 0;

  for (const scenario of cases) {
    console.log('Running', scenario.name);
    const record = intercept(scenario.reply);
    try {
      if (scenario.expected === 503) env.RESEND_API_KEY = undefined;
      const outcome = await send(recipient, code).then(
        () => 'accepted',
        (error: unknown) => (error as { statusCode?: number } | null)?.statusCode,
      );
      check(outcome === scenario.expected, 'service outcome');
      if (scenario.expected === 503) {
        check(record.calls.length === 0, 'no request');
        check(record.delays.length === 0, 'no timeout');
      } else {
        verifyRequest(record, check);
      }
      intercepted += record.calls.length;
      passed++;
    } finally {
      record.restore();
      env.RESEND_API_KEY = savedKey;
    }
  }
  console.log('EMAIL SUMMARY', { passed, scenarios: cases.length, assertions, intercepted });
}
