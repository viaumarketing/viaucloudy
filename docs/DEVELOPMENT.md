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
pnpm stack up              # seeded server + web app with demo accounts (see docs/DEMO.md); pnpm stack down
```

`pnpm dev:server` / `pnpm dev:web` start an empty server (the first visit to the web app offers `/setup`);
`pnpm stack up` gives you a database full of fictional demo titles, artwork and accounts instead.

Server env (`apps/server/.env`, all optional in dev): `DATABASE_URL`, `PUBLIC_URL`, `MEDIA_ROOTS`,
`TMDB_API_KEY`, `TVDB_API_KEY`, `SMTP_URL` … see `apps/server/src/config.ts`.
A variable with an empty (or whitespace-only) value, such as a `HW_ACCEL=` line in `.env`, counts as not set: its
default applies.

`TRUST_PROXY` decides whose `X-Forwarded-For` / `-Proto` / `-Host` the server believes (client IPs feed the
sign-in rate limits, so they must not be forgeable):

| Value | Meaning |
|---|---|
| `true` (default) | every peer — fine in dev and when nothing but the reverse proxy can reach the server |
| `false` or `0` | nobody; the client IP is the TCP peer |
| a hop count, e.g. `1` | the N nearest hops, whatever their address (`docker-compose.yml` uses `1`: Caddy is the only hop and the server port is not published). Never use it on a server clients can reach directly. |
| comma-separated IPs / CIDRs, e.g. `172.18.0.0/16,loopback` | only proxies at those addresses (`loopback`, `linklocal`, `uniquelocal` are accepted too; a `/0` range is not — use `true`) |

Anything else stops the server at start-up with a configuration error.

## Server conventions

- Module layout: `src/modules/<name>/index.ts` (Fastify plugin, default export) + `service.ts`,
  `routes*.ts`, `*.test.ts` next to the code. Route schemas use zod from `@vyntrix/contracts`.
- Typed routes: `const mod: FastifyPluginAsyncZod = async (app) => { app.get('/path', { schema: { response: { 200: Schema } }, onRequest: [app.authenticate, app.requireProfile] }, handler) }`.
- Throw `AppError` / `errors.*` from `src/lib/errors.ts` — never `reply.code(...).send({ ... })` for errors.
- Database access via `app.db` (Drizzle). Never read the `settings` table directly — use `app.services.settings`.
- Schema changes: edit `src/db/schema/*.ts`. **Do not** hand-write or generate migrations during feature work;
  migrations are regenerated (`pnpm --filter @vyntrix/server db:generate`) before release. Tests always push
  the current schema.
- Tests: Vitest with a real Postgres. Use `test/helpers.ts` (`createTestContext`, `createUser`, `t.bearer`) and
  `test/media.ts` (`createSampleVideo`, `createSrt`) for synthetic media. External HTTP (TMDB/TVDB) is
  always mocked — never call real third-party APIs in tests.
- Postgres for tests: `TEST_DATABASE_ADMIN_URL` (default `postgres://postgres:postgres@localhost:5432/postgres`).

## Contracts & client

- Every endpoint's request/response schema lives in `packages/contracts/src/<module>.ts` and is used by the
  server route **and** by `packages/api-client/src/<module>.ts`. Keep them in sync with `docs/API.md`.
- Export everything from the domain file; `packages/contracts/src/index.ts` re-exports all domains.
- React clients use `@vyntrix/app-core` (session store, a TanStack Query hook per endpoint, playback
  controller, capabilities, formatters) rather than calling the api-client directly; see
  [packages/app-core/README.md](../packages/app-core/README.md). Its tests run against a fake fetch route table
  (`packages/app-core/test/fakeServer.ts`), no server needed.

## Web app (`apps/web`)

- Next.js 16 App Router: route `params` / `searchParams` are Promises (`PageSearchParams` in `src/lib/routes.ts`).
  Every route path lives in `routes` (`src/lib/routes.ts`); `?next=` values go through `safeNext`.
- Route groups: `(marketing)` landing page, sign-up, invite links and account, `(watch)` the streaming app, `admin`
  the dashboard. Access is decided on the client by `<Guard require="account" | "watch" | "staff">` in the group
  layouts (rules in `src/components/guards/rules.ts`); there is no `proxy.ts` (Next 16's middleware), the session
  only exists in the browser.
- UI kit in `src/components/ui` (Radix primitives + Tailwind 4, tokens from `@vyntrix/design-tokens/theme.css`).
  Feature components live next to it by area: `marketing`, `auth`, `access` (invite page, "Waiting for access",
  "Your access"), `account`, `profiles`, `catalog`, `player` and `admin`; the route files in `src/app` stay thin.
- `/api/*` is rewritten to `API_INTERNAL_URL` (default `http://localhost:4000`) when the web app is reached
  directly; behind Caddy the proxy sends it to the server first.
- Tests: Vitest + jsdom + Testing Library (`pnpm --filter @vyntrix/web test`), with a fake API in
  `apps/web/test/fake-api.ts`. `pnpm --filter @vyntrix/web build` must pass too (it type-checks and
  prerenders).

## Phone, tablet and TV apps

`apps/mobile`, `apps/tv` (Expo) and `apps/tv-web` (Vite) have their own guide in [APPS.md](APPS.md): how to run them
against a demo stack, their checks (`typecheck`, `test`, `expo export`, `vite build`) and how to build and publish
them.

## Installing dependencies

Several people/agents may work in this checkout at once. Serialize installs:

```bash
flock /tmp/vyntrix-pnpm.lock pnpm add <pkg> --filter <workspace-package>
flock /tmp/vyntrix-pnpm.lock pnpm install
```
