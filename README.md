# Gaza Aid Platform · Backend

A bilingual aid platform for browsing relief projects, following updates and managing a personal account. This portfolio project explores the work behind a reliable sign-up and recovery experience, from email delivery to session management.

**[V1 → V2 case study and engineering log](docs/V2.md)** · [Original implementation](https://github.com/mohamed-saa3d/gaza-aid-platform-backend/tree/176fac7c157404b348852977a2e2050f1b9747bc) · [Compare code](https://github.com/mohamed-saa3d/gaza-aid-platform-backend/compare/176fac7c157404b348852977a2e2050f1b9747bc...v2/backend-improvements)

## What changed

V2 rejected **7 of 7** stale or disabled session cases, up from **1 of 7** in V1. A local comparison of **48,000 authenticated reads** shows the cost of checking sessions and the effect of a second process. See the [scorecard](docs/V2.md#scorecard), [per-trial data](docs/v2-results.json) and [test runner](scripts/profile-load.mjs). The first live email delivery attempt failed at provider authentication. See the [delivery follow-up](docs/V2.md#otp-storage-and-live-delivery-follow-up--21-december-2026).


**Demo scope.** Checkout links and wallet records illustrate donation journeys. No real money is collected or disbursed. Use synthetic data and an isolated database for demonstrations. Live financial processing is outside this portfolio iteration.

## How it works

| Area | Implementation |
| --- | --- |
| HTTP | [Express application](src/app.ts) with TypeScript, Zod and public Arabic / English content |
| Domains | [Feature modules](src/modules) group routes, controllers, validation and services |
| Storage | [Prisma schemas](prisma/schema) for MongoDB with replica set support for transactions |
| Background work | Direct delivery through Resend for OTPs. Redis, BullMQ and a [worker](src/workers/index.ts) for background mail |
| Deployment | [Node server](src/server.ts) or [Vercel entry point](api/index.ts) with a separately hosted worker |

## Review locally

Node.js 22 and npm 10. The read-only inventory needs only Node.js and Git.

```sh
node scripts/api-inventory.mjs
```

For application development, copy [the environment template](.env.example) to a private `.env` and configure a disposable MongoDB replica set, Redis, independent signing secrets, a test administrator and an allowed browser origin. Use a configured sender for email tests and Cloudinary for image uploads. Keep credentials out of commits.

```sh
npm ci
npm run build
npm run dev
```

The local server starts workers and provisions the configured administrator. Use a separate development database. The development API reference is at `/api-docs` and the default route prefix is `/api/v1`. Check the [contract differences](docs/V2.md#api-contract) before integrating a client. The [exported Swagger file](swagger.json) can be regenerated with `npm run swagger:export` after updating the source annotations.

### Integration notes

- User and admin sessions have separate HttpOnly cookies. Protected requests also support bearer access tokens.
- Email verification takes `email` and a six-digit `otp`. Receiving the initial registration response alone does not establish an account.
- Reset now requires `email`, `otp` and `newPassword`. Reauthenticate after changing a password or upgrading from V1.
- Image uploads use multipart form data with `image` for projects and news or `avatar` for a profile. Hosting limits can be lower than the application limit.
- The demonstration withdrawal request accepts an integer `amount` in minor units.
