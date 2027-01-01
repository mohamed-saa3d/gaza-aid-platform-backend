# Step 01 verification — 26 December 2026

Local verification complete; delivery **partial** pending Vercel publishing-policy verification. No application behavior was changed. [Access matrix](step-01-access-matrix.md) covers all 67 operations in 14 routers. Only tests and documentation differ from V2. No merge, auto-merge, frontend edit, deployment setting change or Step 02 work.

## Provenance

- `BASE_SHA=3e97ac2a0f6615a1b92b097da3a6d280d9dde72b`. Live `ls-remote`, fetched `origin/v2/backend-improvements` and initial task HEAD agreed, divergence `0 0`, clean status, branch `step/01-auth-access`. The task branch did not exist locally/remotely; GitHub PR search returned no matching PR. V2 still had the same SHA at the pre-delivery fetch.
- Work ran on Mohamed's Windows machine at `E:\Full_stack\Qaza\full\gaza-backend-review`, a new clone of `mohamed-saa3d/gaza-aid-platform-backend`, then `git switch -c step/01-auth-access --no-track origin/v2/backend-improvements`.
- The pre-existing `backend` directory was clean at `176fac7c157404b348852977a2e2050f1b9747bc` on `main`, but its origin identified **mohamed-saa3d/gaza-aid-platform**, a different repository. It was left untouched. The frontend origin identified `mohamed-saa3d/gaza-aid-platform-frontend`, local `main` at `7d48e6b763c3e9844386b0ece74ea41ae344948e` (newer local snapshot than the request's frontend reference); its existing `next.config.mjs` modification was left untouched. Read-only client review covered `lib/http.ts`, `context/auth-context.tsx` and `middleware.ts`.
- Default tools were Node `24.16.0` / npm `12.0.1`. Commands below used temporary Node `22.24.0` / npm `10.9.4`. No dependency or lockfile changes. `npm ci` reported 18 existing advisories (9 moderate, 4 high, 5 critical); no upgrade/audit fix was applied in this step.
- MongoDB `8.2.7`, a new data directory and loopback listener on `27645`, single-node `rs0`; Windows Cygwin Redis `7.2.7`, a new instance/directory on `16395`, persistence disabled. Services were created for each run and only those process IDs were stopped afterwards. No existing service data was cleared. No Docker project/CI files were added. Docker daemon and WSL were unavailable; native disposable services worked.
- Process-only `NODE_ENV=test`, `DATABASE_URL=mongodb://127.0.0.1:27645/gaza_auth_test?replicaSet=rs0`, `REDIS_URL=redis://127.0.0.1:16395`; three distinct random transient signing/webhook secrets; dummy mail/storage values. No real `.env` was read/copied from another checkout. Workers and real mail, payment and upload actions were not invoked. Email callbacks are captured; the existing provider-rejection case intercepts external fetch and returns a synthetic 403.

## Decisions and request paths

| Decision | Implemented evidence | Deviation |
| --- | --- | --- |
| 01 Baseline first | Reviewed app → authorization → middleware → sessions/JWT → routers/controllers/services; wrote expected policy before tests. New tests passed against unchanged baseline application source. | None; no runtime defect to repair. |
| 02 Preserve design | Existing `requireUser`, `requireAdmin`, `optionalAuth`; `requireAuth === requireUser`; no RBAC layer added. | None. |
| 03 Separate scopes | T02–T05, T11; both cookie pairs select their route's principal, scoped logout preserves the other account. | Repeated HTTP cookie reads, not browser F5. |
| 04 Check current state | T06 plus existing session/normal cases: signature/expiry, stored expiry/revocation, owner, removed/soft-deleted/unverified donor, disabled admin. | No production database used. |
| 05 Ownership | T07 reads A despite B's query id, submits B's ids while editing A's name, then compares B's entire database record unchanged. | Other personal operations reviewed; financial success paths not run. |
| 06 HTTP semantics | T01/T03/T06/T09 return 401; T12 propagates dependency failure and real error middleware produces production-safe 500. | Authenticated authorization 403 N/A: no actual post-auth permission-denial case; login eligibility 403 is not such proof. |
| 07 Special contracts | O/R/L/W documented separately; T10 identity unit only; existing refresh/logout suite retained. | Rating persistence and webhooks deferred. |
| 08 Isolated tests | Fresh local Mongo/Redis per run, synthetic accounts, captured mail, no live payment/upload. | Redis 5 setup was incompatible; replaced test tooling with Redis 7.2.7, no guard changes. |
| 09 Fix only proven issues | No `src`, Prisma, package/lock, deployment or frontend changes. | Tests/documentation only. |
| 10 Review before merge | Local task commits reviewed against BASE_SHA/V2; no merge. | Push/PR blocked until publishing policy can be verified; see delivery section. |

Successful user request: cookie parser exposes `userAccessToken`; `requireUser` calls `authenticateUser(..., 'user')`; `getAccessToken` selects user credentials and enforces any Cookie/Bearer agreement; `verifyToken` verifies the access JWT; `checkAccess` checks scope, owned live session and current eligible account. Only then is `req.user` set. `getProfile` passes its trusted id to `usersService.getProfile`, whose safe select returns that account under `data` with 200. Admin profile follows the same flow using admin cookies/session collection and `req.user.id`.

Rejected request: donor credentials presented to `/admin/profile` establish no acceptable admin identity. Missing admin cookie yields 401, and donor Bearer fails `matchesScope` even with a valid signature. Controller/profile query does not execute and no account `data` is returned. An internal account-store error instead travels to `next(error)`, producing 500; `optionalAuth` does not turn that failure into guest success.

The client retries protected 401 once through scope-specific refresh, then clears that scope on refresh failure. A 403 does not trigger refresh. Client route middleware only checks the presence of an admin refresh cookie; backend validation remains authoritative. No real F5/browser session was tested.

## Executed commands

Every command below ran independently. All completed functional runs exercised unchanged application source at BASE_SHA. Access repeats also included small script-only typing corrections and boolean comparisons that avoid dumping a token or complete stored account if an assertion fails; no before/after application fix exists. Totals count the runner's named `check` assertions, not extra fixture/safety assertions. Scenario counts, assertions and unique route counts are different measures; overlapping runs are **not summed into independent coverage**.

| Command | Environment / expected | Actual baseline → final | Passed / failed / omitted | Exit |
| --- | --- | --- | --- | ---: |
| `node --version` | Node 22 | `22.24.0` (default system was 24.16.0) | Version check only | 0 |
| `npm --version` | npm 10 | `10.9.4` (default system was 12.0.1) | Version check only | 0 |
| `npm ci` | Clean task clone; existing lockfile | Installed 263 packages; lock unchanged | Install, not an assertion suite | 0 |
| `npm run build` | Prisma generate + TypeScript; `src/**/*.ts` only | Passed before and after test additions | No script typing claim from build | 0 / 0 |
| `node scripts/api-inventory.mjs` | Read-only code/Swagger comparison | 14 modules / 67 operations; 59 Swagger operations, 54 names match ignoring prefix, 15 literal matches | Inventory, not an access test | 0 |
| `node --import tsx scripts/auth-integration.ts --sessions` | Fresh Mongo/Redis; 7 stale/disabled cases expected 401 | All seven 401; existing output cases now have assertions | 7 / 0 / 0 cases, 7 named assertions | 0 |
| `node --import tsx scripts/auth-integration.ts` | Fresh Mongo/Redis; existing integration checks | `TOTAL 97` | 97 / 0 / 0 named assertions; legacy script has no separate scenario counter (89 distinct assertion labels) | 0 |
| `node --import tsx scripts/auth-integration.ts --without-redis` | Fresh services; script switches Redis to closed loopback port 1 | `TOTAL 96`; Redis remained unavailable | 96 / 0 named assertions; 2 Redis-counter checks intentionally omitted, 1 offline assertion added (88 distinct labels) | 0 |
| `node --import tsx scripts/auth-integration.ts --access` | Fresh Mongo/Redis; T01–T12 | Three completed runs, each 204 (first, typing correction, safe failure-output correction) | Each run: 12 / 0 / 0 scenarios; 204 / 0 / 0 named assertions, including 1 shared fixture check | 0 each |
| `node node_modules/typescript/bin/tsc --ignoreConfig --noEmit --strict --target ES2022 --module Node16 --moduleResolution node16 --esModuleInterop --skipLibCheck scripts/auth-integration.ts src/types/express-file.d.ts` | Additional script+imported-source typecheck | Passed after script typing corrections and including existing Express declarations | Static types; not HTTP | 0 |

Initial unsuccessful attempts, fully explained:

- Access setup on Redis `5.0.14.1`: exit 1, zero assertions; client requires `HELLO`/RESP3 which this server did not support. No application test executed. Redis 7.2.7 resolved compatibility.
- First Redis 7 startup used a Windows path that Cygwin treated as relative: exit 1, zero assertions, `ECONNREFUSED`. Converted test-tool config/data paths to `/cygdrive/c/...`; fresh run passed. This was outside Git/application code.
- Extra CLI typecheck initially exited 1 with TS5112 because TypeScript 7 needs `--ignoreConfig` when explicit files are supplied. Next attempt exposed two new-script typing issues and omitted existing Express augmentation declarations. Added a tuple annotation and explicit mock cast in the test only; supplied `src/types/express-file.d.ts` on the final command. Final typecheck exit 0. This is not an application regression or runtime fix.

## Acceptance scenarios

All 67 operations are **Reviewed**. The following **Tested** results come from local loopback HTTP unless explicitly identified as unit/mocked. Pre/final results agree on unchanged baseline application code.

| ID | Expected → actual (all completed access runs) | State | Named assertions in each access run | Limits / reused evidence |
| --- | --- | --- | ---: | --- |
| T01 | Guest user/admin profiles → 401; no account data | Tested | 4 | Two routes. |
| T02 | Valid donor/admin → 200, exact id, no password/hash/token/secret fields recursively | Tested | 6 | Cookie-only identities. |
| T03 | Other scope Cookie or Bearer → 401, no cross-account data | Tested | 6 | No artificial 403 expectation. |
| T04 | Both cookie pairs → correct owner for each route on repeated requests | Tested | 12 | Cookie headers reused; not browser/F5. |
| T05 | Each independent scoped logout → 200, other scope cookie not cleared and profile still 200; empty logout → 200 | Tested | 14 | Existing session suite proves revocation; not counted again as new cases. |
| T06 | Expired JWT, expired stored session, wrong session owner, removed donor, unverified donor → 401 | Tested | 5 | Normal suite adds soft-deleted donor and disabled admin access; seven session cases cover rotation/logout/disabled refresh. Admin JWT/stored-expiry variants not separately exercised. |
| T07 | A read/update ignores B's supplied ids; database A updated and full B record unchanged | Tested | 8 | Allowed name field only; no real upload. |
| T08 | `/users/admin/all`: guest/donor 401; admin 200 with fixture and safe fields | Tested | 5 | Safe-field traversal over actual returned array. |
| T09 | Every expected U/A guard is the first registered handler; guest/opposite-scope requests reject 401 | Tested | 103 | 34 actual router stack checks + 68 HTTP denials + 1 exact protected-set comparison. Rejection precedes even deliberately incomplete payload validation. No accepted financial write/upload. |
| T10 | Guest/valid donor/admin-only/invalid credential resolve respectively guest/donor/guest/guest | Tested (identity unit) | 12 | Real optionalAuth/current test store, mocked Request/Response; no rating controller/DB operation. |
| T11 | Bearer-only and matching Cookie+Bearer → same profiles; five identity-field conflicts → null; HTTP conflict → 401 | Tested (HTTP + unit) | 18 | Cookie-only reused from T02; no credential values printed. |
| T12 | Account lookup throws synthetic error → no identity, error propagates; actual production error handler → generic 500 | Tested (isolated dependency mock) | 10 | Both requireUser and optionalAuth; Request/Response are doubles, not HTTP 500 transport. NODE_ENV and dependency restored in finally. |

Coverage union: **45/67 unique operations received HTTP checks**, consisting of all 34 U/A operations, 7 public authentication operations and the 4 R/L operations. The remaining 22 comprise 19 other P, 2 W and 1 O operation; O's identity middleware is unit-tested only. Only user/admin profile reads, profile name update and administrative user listing have successful protected business-response checks in the new access run. Other protected routes have rejection/order coverage; this is not full business coverage. No browser, live preview access test, load test, real mail, payment or upload was run. Authorization 403 is N/A, not an omitted failing case.

## Reproduce

Use Node 22.x/npm 10.x and the committed lockfile. Work in the repository root without a real `.env`. For **each** integration command, provision a **fresh** loopback-only Mongo replica set `rs0` and empty Redis 7+ instance, using new data directories. Verify chosen ports are free first; do not flush or delete data from an existing service. Sync the schema only to this disposable database with `node node_modules/prisma/build/index.js db push --skip-generate`. This does not change committed Prisma files or migrate real data.

PowerShell process environment (no secrets written to files or printed):

```powershell
$env:NODE_ENV = 'test'
$env:DATABASE_URL = 'mongodb://127.0.0.1:27645/gaza_auth_test?replicaSet=rs0'
$env:REDIS_URL = 'redis://127.0.0.1:16395'
$env:JWT_SECRET = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:JWT_REFRESH_SECRET = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:WEBHOOK_SIGNATURE_SECRET = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:JWT_EXPIRES_IN = '15m'
$env:JWT_REFRESH_EXPIRES_IN = '7d'
$env:RESEND_API_KEY = 'isolated-test'
$env:EMAIL_FROM = 'no-reply@example.test'
$env:CLOUDINARY_CLOUD_NAME = 'isolated-test'
$env:CLOUDINARY_API_KEY = 'isolated-test'
$env:CLOUDINARY_API_SECRET = 'isolated-test'
# Remove inherited real admin credentials and rate-limit overrides from this process.
'ADMIN_EMAIL','ADMIN_PASSWORD','RATE_LIMIT_WINDOW_MS','RATE_LIMIT_MAX_REQUESTS','RATE_LIMIT_MAX_READ_REQUESTS' |
  ForEach-Object { [Environment]::SetEnvironmentVariable($_, $null, 'Process') }
node --version
npm --version
npm ci
npm run build
node scripts/api-inventory.mjs
# Fresh disposable Mongo/Redis + schema sync before EACH next command:
node --import tsx scripts/auth-integration.ts --sessions
node --import tsx scripts/auth-integration.ts
node --import tsx scripts/auth-integration.ts --without-redis
node --import tsx scripts/auth-integration.ts --access
node node_modules/typescript/bin/tsc --ignoreConfig --noEmit --strict --target ES2022 --module Node16 --moduleResolution node16 --esModuleInterop --skipLibCheck scripts/auth-integration.ts src/types/express-file.d.ts
```

On this machine, the temporary helper `$env:TEMP\gaza-step01-tools\run-step01.ps1` accepts `-Mode sessions`, `normal`, `offline` or `access`. It creates both isolated services, initializes `rs0` through the installed Mongo driver, syncs the disposable schema, runs exactly one integration command, captures logs privately, prints named results and stops only the service processes it created. Node/npm/Redis binaries and unique test directories are also under that temporary tools directory, outside Git. The installed Mongo executable is `C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe`. This machine-specific helper is retained for review, not a dependency of the committed runner. Its Cygwin Redis configuration uses `/cygdrive/c/...` paths.

## Delivery and follow-up

The GitHub connector read the exact repository, branches, absence of an existing task PR and baseline commit status. No Actions workflow is committed. The old V2 commit has a successful Vercel deployment, which says nothing about a future task branch's environment.

Publishing policy is **Blocked**: project scope `mohameds-projects-b68e5f4b` returns Vercel 403; the connector's accessible team has no matching project. `authorize_team_access` for the team identified by that error returns 404, so it produced no consent URL. No Vercel CLI/token was available. Browser inventory reports both native pipe and browser host unavailable. No UI action or setting change occurred.

Before push, Mohamed must inspect [project Git settings](https://vercel.com/mohameds-projects-b68e5f4b/gaza-aid-platform-backend/settings/git) in the account that owns the project, confirm Production Branch/branch deployment rules and that pushing `step/01-auth-access` cannot trigger production or writes to real data, or restore read access to that project. No secrets need to be sent. Once verified, re-fetch V2, review any base movement, push only the task branch without force, compare local/remote HEAD, and create one Draft PR targeting `v2/backend-improvements`. Until then there is no task-branch remote SHA, Draft PR, GitHub task check result or task Preview URL to claim.

Deferred policy decisions are D1/D2 in the access matrix. No financial business logic was exercised or modified. Login eligibility disclosure and generic error detail policy outside production remain unchanged. Dependency advisories from npm ci need a separate dependency-maintenance step. None of these decisions was silently implemented here.
