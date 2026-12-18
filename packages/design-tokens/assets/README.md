# Vyntrix brand assets

Original Vyntrix identity, shared by the web, phone/tablet and TV apps. Everything here is generated from code
by `apps/web/scripts/generate-brand-assets.mjs` (`pnpm --filter @vyntrix/web brand:assets`); edit the generator,
not the files.

## The logo

- **Mark — "cloud play"**: three cloud lobes on a flat base with a rounded play triangle cut out of the body,
  filled with the brand gradient (`#4C8DFF → #9B6BFF`, top-left to bottom-right). The triangle is a cut-out, so the
  background shows through on any surface.
- **Wordmark**: "Vyntrix" set in Plus Jakarta Sans ExtraBold and converted to outlines (no font needed), in one
  solid colour (`#F4F6FB` on dark backgrounds, ink `#07090F` on light). The mark carries the brand gradient.
- Clear space: at least the height of the play triangle on every side. Minimum size: mark 16 px, horizontal
  logo 96 px wide.
- Do not recolour the gradient, stretch, outline, add effects, or set the wordmark in another typeface.

| File                                                                     | Use                                                               |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `logo/logo-on-dark.svg` / `logo-on-light.svg`                            | Horizontal logo for dark (product UI) / light backgrounds         |
| `logo/logo-white.svg`                                                    | Single-colour white logo (photos, coloured surfaces)              |
| `logo/logo-stacked-on-dark.svg` / `-on-light.svg`                        | Mark above wordmark (splash screens, TV sign-in)                  |
| `logo/wordmark-on-dark.svg` / `-on-light.svg`                            | Wordmark only                                                     |
| `logo/mark.svg`, `mark-white.svg`, `mark-ink.svg`                        | Mark in gradient / white / ink (`#07090F`)                        |
| `icons/app-icon.svg` (+ `icon-192.png`, `icon-512.png`)                  | Rounded app icon with transparent corners (web manifest `any`)    |
| `icons/app-icon-square.svg` (+ `icon-1024.png`, `apple-touch-icon.png`)  | Full-bleed square for iOS / tvOS / app stores (the OS masks it)   |
| `icons/app-icon-maskable.svg` (+ `maskable-192.png`, `maskable-512.png`) | Android adaptive / maskable icon (mark inside the 80 % safe zone) |
| `icons/favicon.svg`, `favicon.ico` (16/32/48), `favicon-*.png`           | Browser tabs                                                      |
| `social/og-image.svg` / `og-image.png`                                   | 1200 × 630 Open Graph / social card                               |

## Sources

- `source/text-outlines.json`: outlined glyphs of the wordmark ("Vyntrix") and the social-card tagline. Each
  entry (`d`, `width`, `bounds`) is the output of `source/outline-text.py` (fontTools + HarfBuzz shaping) run on
  `@fontsource-variable/plus-jakarta-sans` (SIL Open Font License 1.1), instanced at weight 800 (wordmark) and 500
  (tagline):

  ```bash
  python3 -m venv /tmp/fontenv && /tmp/fontenv/bin/pip install fonttools brotli uharfbuzz
  /tmp/fontenv/bin/python source/outline-text.py <plus-jakarta-sans-latin-wght-normal.woff2> 800 Vyntrix
  /tmp/fontenv/bin/python source/outline-text.py <plus-jakarta-sans-latin-wght-normal.woff2> 500 "Your movies and shows, streamed from your own server."
  ```

- The mark geometry (lobe circles, play triangle) lives in the generator script.

Import files from other packages as `@vyntrix/design-tokens/assets/<path>` (exported by `package.json`). The
web app renders the same paths inline (`apps/web/src/components/brand/logo.tsx`), so the logo stays sharp at
every size and its gradient ids never collide.
