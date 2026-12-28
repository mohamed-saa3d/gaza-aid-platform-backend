# Registration and verification · Step 02

28 December 2026 · Base 8680111708c8692365aab27e658e2ff23955fe60 · Isolated Linux replay of the supplied workspace changes.

A new registration keeps a pending request until verification. A successful verification creates a donor without opening a session. Log in separately. Resend after 60 seconds while the request remains valid. After 15 minutes, five incorrect attempts or a failed replacement delivery, start registration again if no account exists. A generic resend acknowledgement does not confirm delivery.

## Changes and evidence

- D01–D03 · [Validation](../src/modules/auth/auth.validation.ts) trims and lowercases registration, resend and verification emails before format checks. Dots, plus tags and passwords are preserved. Pending registration still uses bcrypt.
- D04–D09 · [OTP storage](../src/modules/auth/otp.ts) retains purpose and version binding, expiry checks independent of TTL cleanup, attempt limits and atomic consumption. Consumption and account creation are separate operations. O19 tests recovery between them.
- D10 · [Activation](../src/modules/auth/auth.service.ts) now checks the legacy account ID, address, verification state and soft deletion together at write time. Only the conditional update's missing record error becomes the generic 400. Infrastructure failures remain 5xx.
- D11–D12 · Local mail capture and simulated provider errors only. No real delivery, production writes, frontend or schema changes. Redis-off results cover one local process.

## Results

[Scenario implementation](../scripts/registration-otp.ts) · [Runner](../scripts/auth-integration.ts). Each column below applies independently to both Redis modes. Before combines the completed tests with unchanged V2 application code. The supplied snapshot already contained O02's validation fix but lacked O13. The missing race case was reconstructed with a controlled database write between the lookup and update. The earlier machine's 300-check count was not reproduced.

| ID | Evidence | Before | After | Checks after |
|---|---|---|---|---:|
| O01 | New account pending | Pass | Pass | 9 |
| O02 | Email normalization in three routes | Fail | Pass | 6 |
| O03 | Validation without writes | Pass | Pass | 11 |
| O04 | Stored fields and log redaction | Pass | Pass | 6 |
| O05 | Activation, replay and separate login | Pass | Pass | 10 |
| O06 | Duplicate and ineligible requests | Pass | Pass | 15 |
| O07 | Attempt exhaustion | Pass | Pass | 12 |
| O08 | TTL and expiry at write | Pass | Pass | 10 |
| O09 | Cooldown and replacement | Pass | Pass | 11 |
| O10 | Version binding | Pass | Pass | 5 |
| O11 | Restart after expiry or exhaustion | Pass | Pass | 15 |
| O12 | Legacy account, absent or null deletion timestamp | Pass | Pass | 12 |
| O13 | Concurrent deletion, verification or email change | Fail | Pass | 18 |
| O14 | Competing signups | Pass | Pass | 21 |
| O15 | Concurrent resends | Pass | Pass | 15 |
| O16 | Consumption vs replacement | Pass | Pass | 36 |
| O17 | Purpose and address isolation | Pass | Pass | 11 |
| O18 | Failed send cleanup and retry | Pass | Pass | 31 |
| O19 | Database errors and recovery | Pass | Pass | 17 |
| O20 | Redis state and scenario count | Pass | Pass | 2 |

Each OTP run went from 18/20 (11 failed assertions of 273, exit 1) to 20/20 (273/273, zero skipped, exit 0). O14–O16 and late cleanup in O18 each run three iterations per mode. HTTP and MongoDB assertions are complemented by controlled clock and dependency tests. Existing results before and after, all exit 0: sessions 7, access 204 across 12 cases, normal 97 and offline 96. Build, inventory and final strict script type check passed. Inventory stayed at 14 modules, 67 operations, 59 documented and 54 matches ignoring prefix.

## Reproduction

Node 22.24.0, MongoDB 7.0.14 replica set rs0, Redis 7.2.7. Follow [isolated setup](step-01-verification.md#L81) with new loopback services and schema sync for each integration invocation. Use synthetic credentials and local mail capture. Never point these tests at a shared environment.

~~~sh
npm ci
npm run build
node scripts/api-inventory.mjs
node --import tsx scripts/auth-integration.ts --sessions
node --import tsx scripts/auth-integration.ts --access
node --import tsx scripts/auth-integration.ts
node --import tsx scripts/auth-integration.ts --without-redis
node --import tsx scripts/auth-integration.ts --otp
node --import tsx scripts/auth-integration.ts --otp --without-redis
node node_modules/typescript/bin/tsc --ignoreConfig --noEmit --strict --target ES2022 --module Node16 --moduleResolution node16 --esModuleInterop --skipLibCheck scripts/auth-integration.ts scripts/registration-otp.ts src/types/express-file.d.ts
node --import tsx scripts/generate-swagger-json.ts
~~~

The tsx CLI could not open its IPC socket here. The direct Node invocation ran the same exporter and reproduced the supplied swagger.json byte for byte. Only the three registration operations changed.
