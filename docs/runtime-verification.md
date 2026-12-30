# V2 runtime verification · 30 December 2026

## Integration branch

The integration target is v2/backend-improvements. PRs #8 through #12 were merged in order with merge commits. #5 was included by ancestry. Production main remained at 27a3a1e. The V2 tree after #12 at cd6a370 was identical to the tested 7646bc8 tree. The additional runtime checks change no HTTP routes.

The data branch included the cache success and locale guards before its own merge so the second inactive FAQ read stayed a 404. Its integration script passed. The cache branch received the order-independent fixture assertion and passed with and without Redis. A local harness tried to start another database on an occupied port. The isolated rerun passed.

## Database release checks

Read-only Atlas review of the selected Qaza project. No production index, document or access change was performed.

| Collection | Observed | Release action |
|---|---|---|
| User | Unique email | Retain |
| RefreshSession | Unique tokenHash, compound userId and revokedAt, familyId | Retain |
| AdminSession | Absent from collection list | Provision with adminId and revokedAt before cutover |
| OtpChallenge | otp_expiry TTL on expiresAt | Retain and confirm expiry setting is zero seconds |
| News | Only the default id index | Add descending createdAt and _id sort index |
| Project | Single-field createdAt, status and isUrgent | Add descending createdAt and _id sort index. Retain existing indexes pending usage review |
| PlatformRating | Ordinary userId, guestKey and createdAt indexes | Check duplicates before adding the two partial unique indexes |

Run npm run audit:indexes in an authorized runner with the existing DATABASE_URL pointing to the intended database. Requires listIndexes and aggregate read privileges. No connection value, matching identity or document is printed. Exit 0 means all ten checks matched with zero duplicate groups. Exit 1 means an unmet condition. Exit 2 means the review could not finish. The Atlas UI review did not establish duplicate counts or the exact OTP expiry setting.

The isolated replica set had seven matches immediately after schema setup. After the actual registration and rating paths installed their managed indexes all ten matched. A separate fixture detected one duplicate group and returned no identity. Document count and indexes were unchanged by the audit. Do not run the fixture scripts or Prisma schema push against production. Do not rely on first-request index creation for rollout.

## Worker

After building, npm run worker starts the existing long-running entrypoint without starting HTTP or seeding an administrator. Use one supervised worker service with the intended Redis database, Mongo replica set, application secrets, authorized mail key and verified sender. A non-Vercel server already starts workers in process. Check for existing consumers before starting another. The Vercel API entrypoint exports only Express. A successful preview does not establish a persistent worker.

Run node scripts/worker-lifecycle.cjs only with NODE_ENV=test and empty disposable loopback services configured as in the [test report](steps-00-23.md). Each of two rounds enqueued a job with no worker, started the compiled worker in a separate process, verified single consumption and a persisted checkpoint, and verified clean shutdown. Mongo, Redis and BullMQ were real. Outgoing provider requests were intercepted. No hosted worker was provisioned or verified.

## Service boundaries

Production health and a public news read returned HTTP 200 with the frontend origin allowed. The signed-in #12 preview initially reported both dependencies unavailable, later served news and reported Mongo available while Redis remained unavailable. Input and unauthenticated profile checks returned the expected error envelopes. Dashboard variable names were present for both environments. Values were never retrieved. Confirm the Redis service, network and credentials in the intended environment before enabling campaigns.

The production API supplied news and project Cloudinary URLs. Both images returned HTTP 200 and image/jpeg. Upload, replacement and deletion remain isolated provider simulations. Resend history showed both delivery and bounce events. No fresh live email or broadcast was attempted without an authorized test account. The owner's confirmation of two mailbox activations remains separate evidence.

No client code changes in this follow-up. See [the frontend contract and workload](steps-00-23.md). Production migration, external worker hosting, and a signed-in end-to-end release test are still outstanding.
