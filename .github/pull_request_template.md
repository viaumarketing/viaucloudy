## What and why

<!-- What does this change, and why is it needed? Link the issue if there is one (Fixes #123). -->

## How it was tested

<!-- Commands you ran, screens you checked, devices you tried. -->

## Checklist

- [ ] `pnpm typecheck` and `pnpm test` pass locally
- [ ] API changes are reflected in `packages/contracts`, `packages/api-client` and `docs/API.md`
- [ ] Database schema changes: migrations regenerated (`pnpm --filter @viaucloudy/server db:generate`) or planned before release
- [ ] New settings / environment variables are documented (`apps/server/src/config.ts`, `deploy/`)
- [ ] No secrets, keys or personal data in code, logs or test fixtures
