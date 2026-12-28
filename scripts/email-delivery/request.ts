export type Check = (condition: boolean, label: string) => asserts condition;

export const recipient = 'recipient@example.test';
export const code = '123456';

// Capture first. Assertions inside fetch could be swallowed by the service's 502 mapping.
export function intercept(reply: () => Promise<Response>) {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  const signal = new AbortController().signal;
  const delays: number[] = [];
  const calls: Parameters<typeof fetch>[] = [];

  AbortSignal.timeout = ms => {
    delays.push(ms);
    return signal;
  };
  globalThis.fetch = async (...args) => {
    calls.push(args);
    if (args[0] !== 'https://api.resend.com/emails') throw new Error('Unexpected destination');
    return reply();
  };

  return {
    calls, delays, signal,
    restore() {
      globalThis.fetch = originalFetch;
      AbortSignal.timeout = originalTimeout;
    },
  };
}

export function verifyRequest(record: ReturnType<typeof intercept>, check: Check) {
  check(record.calls.length === 1, 'single request');
  check(record.delays.length === 1 && record.delays[0] === 10_000, 'timeout duration');
  const [url, options] = record.calls[0];
  check(url === 'https://api.resend.com/emails', 'destination');
  check(options?.method === 'POST', 'POST method');
  check(options.signal === record.signal, 'timeout signal identity');

  const headers = new Headers(options.headers);
  check(headers.get('authorization') === 'Bearer isolated-test', 'authorization');
  check(headers.get('content-type') === 'application/json', 'content type');
  check(typeof options.body === 'string', 'serialized body');
  const mail = JSON.parse(options.body);
  check(mail.from === 'sender@example.test', 'sender');
  check(Array.isArray(mail.to) && mail.to.length === 1 && mail.to[0] === recipient, 'single recipient');
  check(!mail.cc && !mail.bcc, 'no additional recipients');
  check(mail.subject === 'Gaza Aid | Verify your email', 'subject');
  check(typeof mail.html === 'string' && mail.html.includes('Verify your email'), 'verification purpose');
  check(mail.html.includes('Your verification OTP is:'), 'verification label');
  check(mail.html.includes('>' + code + '<'), 'verification code');
  check(mail.html.includes('expires in 15 minutes'), 'expiry');
}
