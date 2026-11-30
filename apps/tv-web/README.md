# ViauCloudy for Samsung Tizen and LG webOS

The 10-foot ViauCloudy app for Samsung Smart TVs (Tizen 5.5+) and LG TVs (webOS 5+): Vite + React 19, D-pad focus
with norigin-spatial-navigation, hls.js with the TV's built-in HLS player as fallback, and the shared
`@viaucloudy/app-core` / `api-client` packages. Designed at 1920 × 1080 and scaled to the screen.

```bash
pnpm dev               # http://127.0.0.1:5207 (arrow keys = D-pad, Enter = OK, Escape / Backspace = Back)
pnpm test              # Vitest
pnpm build             # tsc + vite build → dist/
pnpm package:tizen     # dist-tizen/ViauCloudy-<version>-unsigned.wgt (+ the signing command)
pnpm package:webos     # dist-webos/app.viaucloudy.tv_<version>_all.ipk (ares-package)
```

The server must allow the app's origin: `CORS_ORIGINS=null,file://` (installed apps run from `file://`). Everything
else — screens, remote keys, sessions, playback, developer-mode installs and store submission — is in
[docs/APPS.md](../../docs/APPS.md#samsung-tizen--lg-webos-app-appstv-web).
