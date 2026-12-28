// Run in a dedicated test process. No application imports before this guard.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { runScenarios } from './email-delivery/scenarios';

async function main() {
  if (process.env.NODE_ENV !== 'test' || existsSync('.env') ||
      (process.env.RESEND_API_KEY && process.env.RESEND_API_KEY !== 'isolated-test')) {
    console.error('Use NODE_ENV=test in a clean checkout without .env or live credentials.');
    process.exitCode = 1;
    return;
  }

  Object.assign(process.env, {
    JWT_SECRET: randomUUID(),
    JWT_REFRESH_SECRET: randomUUID(),
    WEBHOOK_SIGNATURE_SECRET: randomUUID(),
    RESEND_API_KEY: 'isolated-test',
    EMAIL_FROM: 'sender@example.test',
  });

  // tsx resolves these Node16 imports to the project's TypeScript files.
  const { env } = await import('../src/config/env.js');
  const { emailService } = await import('../src/shared/services/email.service.js');
  await runScenarios(env, emailService.sendVerificationEmail);
}

main().catch(() => {
  // Never include provider errors, mail payloads or environment values.
  console.error('Email contract suite failed. Check the last scenario and test environment.');
  process.exitCode = 1;
});
