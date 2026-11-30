# Metadata attribution (TMDB, TheTVDB)

The storefront footer and the About page show the attribution both metadata providers require
(`attribution.tsx`):

- **TMDB**: the TMDB logo next to the notice _"This product uses the TMDB API but is not endorsed or certified by
  TMDB."_ The logo must be less prominent than the service's own brand.
- **TheTVDB**: _"TV information and images are provided by TheTVDB.com, but we are not endorsed or certified by
  TheTVDB.com or its affiliates."_ with a link to thetvdb.com.

## Adding the official TMDB logo

The official logo file is not bundled: it has to be used exactly as TMDB publishes it, and the build runs
offline. Until it is added, `TmdbLogo` renders a dashed slot labelled "TMDB" (accessible name "TMDB logo") of
the same size, so the layout does not change when the real file arrives.

1. Download one of the approved logos (the compact blue "short" logo suits the footer) from TMDB's
   logos & attribution page: <https://www.themoviedb.org/about/logos-attribution>.
2. Save it as `apps/web/public/attribution/tmdb.svg` (PNG works too). Do not recolour, crop or redraw it.
3. Point the web app at it, either:
   - permanently (recommended, also for the published Docker image): change the fallback of `TMDB_LOGO_SRC` in
     `attribution.tsx` from `null` to `'/attribution/tmdb.svg'` and commit the file, or
   - for one build: `NEXT_PUBLIC_TMDB_LOGO_URL=/attribution/tmdb.svg pnpm --filter @viaucloudy/web build` (the
     value is read at build time; the Docker build only forwards the build arguments its Dockerfile declares).

The logo renders 16 px high in the footer and 24 px on the About page; the notice text stays next to it.
