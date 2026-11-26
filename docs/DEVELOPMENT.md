# Development guide

## Prerequisites

- Node.js 22+, pnpm 10 (`corepack enable`)
- PostgreSQL 16 (local or `docker run -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:16-alpine`)
- ffmpeg + ffprobe on PATH

## Common commands

```bash
pnpm install
pnpm dev:server            # API on http://localhost:4000 (docs at /api/docs)
pnpm dev:web               # web on http://localhost:3000 (proxies /api to :4000)
pnpm typecheck && pnpm test
```

Server env (`apps/server/.env`, all optional in dev): `DATABASE_URL`, `PUBLIC_URL`, `MEDIA_ROOTS`,
`TMDB_API_KEY`, `TVDB_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` … see `apps/server/src/config.ts`.

`TRUST_PROXY` decides whose `X-Forwarded-For` / `-Proto` / `-Host` the server believes (client IPs feed the
sign-in rate limits, so they must not be forgeable):

| Value | Meaning |
|---|---|
| `true` (default) | every peer — fine in dev and when nothing but the reverse proxy can reach the server |
| `false` or `0` | nobody; the client IP is the TCP peer |
| a hop count, e.g. `1` | the N nearest hops, whatever their address (`docker-compose.yml` uses `1`: Caddy is the only hop and the server port is not published). Never use it on a server clients can reach directly. |
| comma-separated IPs / CIDRs, e.g. `172.18.0.0/16,loopback` | only proxies at those addresses (`loopback`, `linklocal`, `uniquelocal` are accepted too) |

Anything else stops the server at start-up with a configuration error.

## Server conventions

- Module layout: `src/modules/<name>/index.ts` (Fastify plugin, default export) + `service.ts`,
  `routes*.ts`, `*.test.ts` next to the code. Route schemas use zod from `@viaucloudy/contracts`.
- Typed routes: `const mod: FastifyPluginAsyncZod = async (app) => { app.get('/path', { schema: { response: { 200: Schema } }, onRequest: [app.authenticate, app.requireProfile] }, handler) }`.
- Throw `AppError` / `errors.*` from `src/lib/errors.ts` — never `reply.code(...).send({ ... })` for errors.
- Database access via `app.db` (Drizzle). Never read the `settings` table directly — use `app.services.settings`.
- Schema changes: edit `src/db/schema/*.ts`. **Do not** hand-write or generate migrations during feature work;
  migrations are regenerated (`pnpm --filter @viaucloudy/server db:generate`) before release. Tests always push
  the current schema.
- Tests: Vitest with a real Postgres. Use `test/helpers.ts` (`createTestContext`, `createUser`, `t.bearer`) and
  `test/media.ts` (`createSampleVideo`, `createSrt`) for synthetic media. External HTTP (TMDB/TVDB/Stripe) is
  always mocked — never call real third-party APIs in tests.
- Postgres for tests: `TEST_DATABASE_ADMIN_URL` (default `postgres://postgres:postgres@localhost:5432/postgres`).

## Contracts & client

- Every endpoint's request/response schema lives in `packages/contracts/src/<module>.ts` and is used by the
  server route **and** by `packages/api-client/src/<module>.ts`. Keep them in sync with `docs/API.md`.
- Export everything from the domain file; `packages/contracts/src/index.ts` re-exports all domains.

## Installing dependencies

Several people/agents may work in this checkout at once. Serialize installs:

```bash
flock /tmp/viaucloudy-pnpm.lock pnpm add <pkg> --filter <workspace-package>
flock /tmp/viaucloudy-pnpm.lock pnpm install
```
