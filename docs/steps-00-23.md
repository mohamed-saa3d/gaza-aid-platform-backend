# Backend V2 review through Step 23 · 30 December 2026

[Plan](https://app.notion.com/p/444cecf2e7e6818b9ae9d16626088a78) · [Pull requests](https://github.com/mohamed-saa3d/gaza-aid-platform-backend/pulls) · [Local measurements](profile-2026-12-30.json)

## Delivery status

The first draft targets v2/backend-improvements at 037c555. Each later draft depends on its predecessor. Review the combined tip before deployment. Merge the first approved change to V2 and retarget each dependent PR to updated V2 in sequence, retaining history. Keep the old Step 03 draft #5 out of a second merge since #8 includes 347a6df. The repeated FAQ test in the data branch depends on the cache correction in the following branch. The final branch also carries test-driven fixes across earlier steps. No release to main, production migration or live campaign was performed.

| Step | What was checked and changed |
|---|---|
| 00 | Baseline #3 merged to main. The V2 inventory before and after counted 67 operations across 14 modules. Existing export has 59 operations and 54 matches ignoring prefixes. Full Swagger work stays deferred. |
| 01–02 | #2 and #4 merged to V2. Verified access, protected-route order, role isolation, registration races, scoped cleanup, eligibility and OTP expiry with both Redis modes. |
| 03 | Production backend #6 and #7 and frontend #9 were already merged to main. Owner confirmed two received messages and two independent account activations. [Evidence boundaries](step-03-email-delivery.md). |
| 04–06 | Both cookie sets use signed token expiries. Profile reload works with cookies alone. Refresh rotates once. Logout preserves a second device. Password reset revokes both. Change, soft deletion and disabled admin checks passed. Email normalization now precedes format checks throughout donor auth. |
| 07 | Sensitive limits share Redis. A two-process trial alternated 12 requests to the verification limiter. With Redis, 5 passed and 7 returned 429. Without Redis, 10 passed and 2 returned 429. The fallback budget multiplies with process count. OTP attempt checks remain in Mongo. |
| 08–09 | Invalid JSON returns 400 and oversized JSON 413. List parameters use positive integers, page up to 100000 and limit up to 100. Project and news ties sort by descending id. |
| 10 | Local Mongo executionStats on 2000 synthetic rows each for News and Project, 10 rows per timestamp, descending createdAt and _id, limit 10. Project used deletedAt null. Examined 2000 documents with explicit sort before, 10 documents and 10 keys without blocking sort after. Direct query experiment excludes production data skew and Prisma pipeline overhead. |
| 11 | Eight concurrent writes per identity yielded one donor and one guest rating. Reload returned the donor's own value. Partial unique indexes exclude missing identities. Existing duplicate records require review before enabling writes. |
| 12 | Project completion uses completedAt in list, detail and UTC history. Reopening clears the current completion date. A legacy completion without a date contributes only to the current snapshot. This is not a historical event ledger. Public detail reads hide inactive FAQs and live streams. |
| 13 | Avatar upload failure preserved the old asset. Simulated persistence failure cleaned the unreferenced replacement. Image-only news and project edits succeeded. Empty requests failed. Cloudinary was stubbed. A failed cleanup requires reconciliation. |
| 14–16 | Cache only successful 200 responses by namespace version, resolved locale and URL for at most 60 seconds. A repeat hidden FAQ previously changed from 404 to 200, now 404 twice. Category create returned 201 with Redis down. One hit and three misses in a four-read online fixture, four bypasses offline. Ten simultaneous cold reads invoked the list service once. Category writes rotate projects too. A synthetic donation update invalidated project data and replay did not increment twice. |
| 17 | Redis command deadline 1 s with offline replay disabled. OTP provider timeout 10 s. Upload and cleanup have 10 s limits. Readiness bounds the Mongo wait at 1.5 s. A caller timeout alone cannot cancel an already issued remote write. A missed invalidation can leave another instance stale until TTL. |
| 18 | A real BullMQ worker processed two active subscribers and skipped an inactive fixture. A simulated lost acknowledgement caused three provider calls with two unique keys. The second attempt reused the same key. Duplicate enqueue returned one job id, conflicting payload 409, unavailable queue 503. |
| 19–22 | The profile path read the donor twice in addition to checking the session. Reusing the verified projection reduces three logical reads to two without retaining identity between requests. See the workload below. |
| 23 | Health stays independent. Readiness reports Mongo and Redis separately. A simulated stalled database returned 503 while health returned 200, with and without Redis. Both endpoints use no-store. HTTP logs cover slow requests and 5xx responses, plus optional LOG_REQUESTS=true. Workers log job age and attempt on start. |

## Profile workload

Node 22.24.0, MongoDB 7.0.24 single-node rs0, Redis 7.2.7, one synthetic verified donor, loopback HTTP proxy and eight concurrent clients. Run node --import tsx scripts/profile-load.mjs --quick in an isolated environment. Compared 615048c and 5c28021 with 80 warmups per trial and 400 measured responses. Each response required a 200 and the fixture email. No errors across 3200 measured requests. Every two-worker trial split exactly 200/200.

| Version | Processes | Requests/s | p50 ms | p95 ms | p99 ms |
|---|---:|---:|---:|---:|---:|
| Before | 1 | 92.56 | 68.42 | 175.83 | 361.34 |
| Before | 2 | 51.87 | 120.69 | 396.48 | 472.45 |
| Before | 2 | 74.98 | 84.20 | 262.99 | 367.22 |
| Before | 1 | 102.56 | 68.90 | 142.97 | 183.39 |
| After | 1 | 111.71 | 61.20 | 150.20 | 370.00 |
| After | 2 | 93.13 | 74.04 | 171.32 | 212.91 |
| After | 2 | 152.83 | 46.02 | 100.15 | 133.40 |
| After | 1 | 89.53 | 73.88 | 186.79 | 256.01 |

Single-process results varied in both directions. Both two-process trials improved in this sample. Shared host activity and short runs prevent a production capacity estimate or a general scaling recommendation.

## Frontend and rollout

Reviewed frontend main at 62e513e. No frontend files changed. The shared HTTP client already uses credentials, separate refresh paths and locale headers. Keep the login redirect after verification. A profile reload was tested over HTTP. Browser cookie policy and deployed cross-origin behavior still need preview validation.

- Keep list limit at 100 or below. GET /api/v1/users/me/donations now defaults to the first 100. The current DonationHistoryList renders an empty local array. Fetch pages when implementing that screen.
- Treat completedAt as nullable. Show unpublished resources as unavailable on 404. Preserve credentials on rating submission and stats reload.
- Limit jpeg, png and webp images to 4 MiB. Handle 400 and 413. Use avatar for PATCH /users/me/avatar and image for PUT /news/{id} or /projects/{id} under the API prefix.
- POST /api/v1/subscribers/broadcast accepts an Idempotency-Key of 8–128 ASCII letters, numbers, underscores or hyphens. Generate one UUID per campaign and reuse on retries. Identical payloads without a key share a job while retained. Treat queued as pending. Inspect failed jobs before resending. Completed and failed jobs use age-based retention. A worker stops a campaign after 23 hours to stay within [Resend's deduplication window](https://resend.com/docs/dashboard/emails/idempotency-keys). No permanent exactly-once guarantee.
- Review index changes on a staging copy. Preflight PlatformRating for duplicate non-null userId and guestKey groups. Resolve conflicts with the owner. The API creates partial unique indexes on first write and returns 503 on failure. Preserve the manually managed OTP TTL and rating indexes when reconciling Prisma. Check AdminSession creation, legacy sessions, sender configuration and reset delivery before release.
- Deploy a persistent worker with the same Redis database, Mongo and authorized sender as the API. Vercel functions do not run the worker. Drain old mock workers before routing campaign-v2 jobs. No live campaign or real Cloudinary mutation was used. On regression stop campaign consumption, revert the application release and retain data and queue checkpoints for review.

## Reproduction and results

Use fresh loopback databases only. Use NODE_ENV=test, DATABASE_URL=mongodb://127.0.0.1:27017/gaza_auth_test?replicaSet=rs0 and REDIS_URL=redis://127.0.0.1:6379 with synthetic JWT_SECRET, JWT_REFRESH_SECRET and WEBHOOK_SIGNATURE_SECRET values. No live keys or .env. Install locked dependencies, run npm run build and apply the Prisma schema only to the disposable database. Use fresh Redis for each limiter run and fresh Mongo for each fixture suite.

- node --import tsx scripts/auth-integration.ts with --access, --sessions, --otp or no flag. Repeat each with --without-redis. Access 209/209 per mode after updating the guard-order assertion and adding dependency failure coverage. Sessions 9/9 per mode. OTP 20 scenarios and 273 assertions per mode. General lifecycle 98 online and 97 offline.
- npm run email:delivery passed 15 scenarios and 242 assertions. node --test scripts/verification-sender.test.cjs passed 8. node scripts/registration-offline.cjs passed including uppercase and padded login. The strict authentication script type check in the Step 03 notes passed.
- Run node scripts/data-checks.cjs, node scripts/shared-limits.cjs, node scripts/readiness.cjs and node scripts/cache-worker-checks.cjs. Repeat readiness with REDIS_URL=redis://127.0.0.1:1 and cache-worker-checks with the same offline URL plus --offline. All passed on local services. Intentional provider, database and duplicate key errors are expected in these fixtures.
- Checks ran incrementally on the stack. Access was rerun after the profile optimization, and targeted media and registration tests after final validation changes. No production tests, frontend build, browser automation, sustained load, or external alert delivery are included.
