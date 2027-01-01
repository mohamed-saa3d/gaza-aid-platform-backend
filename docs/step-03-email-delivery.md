# Step 03 · Verification email delivery

**30 December 2026** · The owner confirmed receipt and activation of two accounts on independent mailboxes. The branch integrates the production sender and bilingual template from main. Local synthetic verification passed for both addresses including replay rejection. No live messages were sent by the reviewer. Provider events, latency, folder placement and the precise deployed revision for each live attempt remain unmeasured.

The original review below describes the earlier draft. See [current evidence](steps-00-23.md).

## What changed

The work branch `step/03-email-delivery` started from V2 `037c555741f58a289659d31ca985b43437eafe8b`. Review compared the published test at `53eecabfc889b1935beeba461566d8ce4f133be2` with a separate working copy. The revised code is `36623fb702c8f397bea6a668266c46c77236af00`. Only tests, the test command and documentation change. Local Windows worktree state beyond the supplied file was not inspected.

Read [scenarios](../scripts/email-delivery/scenarios.ts) for expected outcomes, [request](../scripts/email-delivery/request.ts) for the intercepted HTTP contract and [the entry point](../scripts/email-delivery.ts) for process isolation. The service catches fetch failures and maps them to 502. Checking captured requests after that catch prevents a failed assertion from looking like an expected provider failure.

| Test version | Synthetic results | Strict script check | Deliberate defects detected |
|---|---|---|---|
| Published | 10 reported checks | Exit 0 | 1/14 |
| Intermediate working copy | 10 scenarios, 140 reported assertions | Exit 1, TS2835 and TS2307 on dynamic imports | 12/14 |
| Revised | 15 scenarios, 242 passing assertions, 14 intercepted fetches | Exit 0 | 14/14 |

Each variant ran independently against temporary copies of the service. The defects changed the destination, HTTP success check, timeout presence, duration, signal identity, recipient, extra BCC, sender, method, subject, code, authorization, request count and missing-key check. The intermediate test missed the unrelated signal and extra BCC. A detected defect means the suite exited 1. All three unmodified service runs exited 0. No mutation was applied to the work branch.

## Reproduction

Use a fresh checkout without .env or live credentials. The email suite creates process-only JWT, refresh and webhook settings and an example.test sender. It replaces fetch and AbortSignal.timeout per case and restores both in finally. A conflicting synthetic marker and non-test mode were rejected without printing the marker. Counts cover intercepted fetches only. The timeout test checks configuration and simulated errors, not elapsed delivery time.

```sh
npm ci
npm run build
node scripts/api-inventory.mjs
node node_modules/typescript/bin/tsc --ignoreConfig --noEmit --strict --target ES2022 --module Node16 --moduleResolution node16 --esModuleInterop --skipLibCheck scripts/auth-integration.ts scripts/registration-otp.ts scripts/email-delivery.ts src/types/express-file.d.ts
NODE_ENV=test npm run email:delivery
```

On Windows PowerShell replace the last line with `cmd.exe /d /c "set NODE_ENV=test&&npm run email:delivery"`. The command uses node --import tsx because the standalone tsx launcher could not create its IPC socket in the review environment.

## Independent regression runs

Linux, Node 22.24.0, npm 10.9.11, locked dependencies, MongoDB 7.0.24 rs0 and Redis 7.2.7. Source, schema, tests, configuration and inventory inputs were materialized by Git blob identity in an isolated workspace with a local Git index. No Windows files were synchronized. MongoDB 8.0.16 could not initialize its allocator here. MongoDB 7 ran on loopback TCP with Unix sockets and diagnostic collection disabled.

Use the [Step 01 isolation procedure](step-01-verification.md). Each row below used a new empty local service pair and temporary process values. Before each run the local schema was applied with `node node_modules/prisma/build/index.js db push --skip-generate`. The baseline used ports 27645/16395 and the repeat used 27646/16396. Offline cases redirected Redis to closed loopback port 1. The integration runner captures mail. No real mail is needed.

Run each mode with `node --import tsx scripts/auth-integration.ts` plus the indicated arguments.

| Mode | Baseline | Revised | Exit codes |
|---|---|---|---|
| --sessions | 7 | 7 | 0 / 0 |
| --access | 204 checks, 12 scenarios | 204 checks, 12 scenarios | 0 / 0 |
| Default | 97 | 97 | 0 / 0 |
| --without-redis | 96 | 96 | 0 / 0 |
| --otp | 20 scenarios, 273 checks | 20 scenarios, 273 checks | 0 / 0 |
| --otp --without-redis | 20 scenarios, 273 checks | 20 scenarios, 273 checks | 0 / 0 |

Dependency installation exited 0. Build and inventory exited 0 before and after. Both inventories reported 14 modules, 67 operations, 59 documented and 54 matching after prefix normalization.

## Acceptance record

| IDs | Evidence and remaining work |
|---|---|
| D01, E01 | Remote ancestry verified. Independent snapshot only. The original clean-start report remains unverified on Windows. |
| D02, D06, D10, E02–E05 | Retained direct delivery and 10-second timeout. Verified sender, recipient, subject without code, purpose, code and 15-minute HTML notice. Success requires a provider id. Missing or empty id, malformed JSON, 401/403/500/503 with and without id, network failure and simulated timeout produced 502. Missing key produced 503 without a fetch. |
| D11, E06–E07 | O18 and O19 passed in both modes. The test reports fixed labels and aggregate counts. No credentials or message dumps are included. |
| D03–D05, D07–D09, E08–E10 | Pending live process settings, authorized inbox access and prior-attempt reconciliation. Historical provider 401 and API 502 are not a current diagnosis. |
| D12, E11–E12 | Local results above. Track protected branch, preview and review status on the draft PR for the current SHA. |

## Earlier live test protocol and evidence gaps

Use separate temporary local services and the actual register handler. Confirm a restricted sender key, verified domain, free quota and ownership of two distinct inboxes before any send. Check for prior attempts first. Complete A before B. Record each attempt separately with anonymous labels.

| Inbox | Register | Accepted | Provider event | Folder | API time | First observed | Activation time | Verify | Replay | Login/profile |
|---|---|---|---|---|---|---|---|---|---|---|
| A | Owner confirmed activation | — | — | — | — | — | — | — | — | — |
| B | Owner confirmed activation | — | — | — | — | — | — | — | — | — |

Verify one pending challenge and no user before activation. Use only the newly received code. Confirm one verified donor and no automatic session, replay rejection, then separate login, matching profile and logout. Separate spam from inbox placement. First observation is an upper bound. Do not infer receipt from provider acceptance or calculate percentiles for two messages.
