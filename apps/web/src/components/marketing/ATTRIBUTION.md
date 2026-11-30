# Metadata attribution (TMDB, TheTVDB)

The storefront footer and the About page show the attribution both metadata providers require
(`attribution.tsx`):

- **TMDB**: the TMDB logo next to the notice _"This product uses the TMDB API but is not endorsed or certified by
  TMDB."_ The logo must be less prominent than the service's own brand.
- **TheTVDB**: _"TV information and images are provided by TheTVDB.com, but we are not endorsed or certified by
  TheTVDB.com or its affiliates."_ with a link to thetvdb.com.

## Adding the official TMDB logo

The official logo file is not bundled: it has to be used exactly as TMDB publishes it, and the build runs
offline. Until it is configured, `TmdbLogo` renders a dashed slot labelled "TMDB" (accessible name "TMDB logo")
of the same size, so the layout does not change when the real file arrives.

The page asks the web app's own endpoint `/attribution/tmdb-logo` (`app/attribution/tmdb-logo/route.ts`) for the
logo, once per page load. It answers with a redirect to the configured file, read **at request time**, or with
**204 No Content** while no logo is configured: the placeholder then stays, no image is requested, and the browser
console stays clean (a 404 would be logged as a failed load on every page). A configured file that fails to load
keeps the placeholder too. Browsers keep the answer for five minutes.

1. Pick one of the approved logos (the compact blue "short" logo suits the footer) on TMDB's logos &
   attribution page: <https://www.themoviedb.org/about/logos-attribution>. Do not recolour, crop or redraw it.
2. Point the web app at it, either:
   - **at runtime** (NAS operators, the published Docker image): set `TMDB_LOGO_URL` for the web container to the
     file's `https://` address, e.g. a copy on your own website. In the Compose stack: `TMDB_LOGO_URL=...` in
     `deploy/.env`, then `docker compose up -d` (no rebuild). A path on the site (`/attribution/tmdb.svg`) works
     for files that were in `apps/web/public/` when the image was built.
   - **at build time** (fallback, used when `TMDB_LOGO_URL` is unset): save the file as
     `apps/web/public/attribution/tmdb.svg` (PNG works too) and build with
     `NEXT_PUBLIC_TMDB_LOGO_URL=/attribution/tmdb.svg pnpm --filter @viaucloudy/web build`. With a build-time
     value the logo shows on first paint; a runtime-only value replaces the placeholder once the browser has
     loaded it.

Only `https://` / `http://` addresses and paths on the site are accepted; anything else is ignored. The logo
renders 16 px high in the footer and 24 px on the About page; the notice text stays next to it.
