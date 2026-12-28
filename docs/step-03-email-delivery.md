# Step 03 · Email Delivery

## Scope

This report records the Step 03 implementation and local evidence only. It does not claim inbox delivery or activation until independent inbox observations and application verification are recorded.

## Starting state

- Base commit: `037c555741f58a289659d31ca985b43437eafe8b`
- V2 was the source of truth.
- The starting worktree was clean and matched `origin/v2/backend-improvements`.
- The task branch was `step/03-email-delivery`.
- No merge, force push, branch deletion or reset was used.

## Environment

- Host: local Windows worktree
- Toolchain observed: Node `24.16.0`, npm `12.0.1`
- Required project toolchain: Node `22.x`, npm `10.x`
- Provider contracts use `test@example.test` and `isolated-test`.
- Real network calls are prohibited in the contract runner.

## Audit

| Source | Finding | Decision |
|---|---|---|
| `auth.routes.ts` | Register and verify routes are mounted on `/api/v1/auth` | Test the original HTTP routes |
| `auth.service.ts` | Registration creates a pending challenge and sends mail after the challenge is written | Retain direct delivery |
| `otp.ts` | Challenges expire after 15 minutes and failed delivery deletes the challenge | Retain cleanup behavior |
| `email.service.ts` | Direct Resend call uses a 10-second timeout and requires an accepted `id` | Test response contracts |
| `email.templates.ts` | Verification subject and template contain a six-digit code and 15-minute expiry | Recheck before live use |
| `auth-integration.ts` | Existing provider mock replaces mail and does not prove delivery | Keep mock isolated |

## Provider contract

Run:

```sh
NODE_ENV=test RESEND_API_KEY=isolated-test npm run email:delivery
```

The runner intercepts every fetch call and verifies success with an id, 2xx without id, invalid JSON, 401/403/500/503 responses, network errors, timeout errors and missing-key behavior.

Observed result: 10 assertions passed. The runner made zero real network calls and used no real recipient address.

## Live delivery

Status: pending independent inbox access.

No two independent mailbox addresses, Resend credentials or Gmail observations are present in the workspace evidence. A live request is not started until a valid sending key and verified From domain are supplied through a secure local process. No real inbox or production data is recorded in this repository.

## Required rechecks

- Build and TypeScript
- API inventory
- Authentication integration runner
- OTP runner in Redis and without-Redis modes
- Provider-contract runner
