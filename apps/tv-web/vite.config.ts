import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Oldest engines the build runs on: Tizen 5.5 (2020 Samsung TVs, Chromium 69) and webOS 5 (2020 LG TVs,
 * Chromium 68). Syntax is lowered to this target by Oxc; the few newer built-ins the app uses are polyfilled in
 * src/polyfills.ts. Override with TV_BUILD_TARGET (e.g. `chrome79` for webOS 6 / Tizen 6+ only).
 */
const TARGET = process.env.TV_BUILD_TARGET ?? 'chrome68';

/**
 * Installed TV apps load `index.html` from `file://` (Tizen: the widget folder, webOS: the app folder), where
 * Chromium refuses ES module scripts and `crossorigin` fetches ("Cross origin requests are only supported for
 * protocol schemes: http, https …"). The build is therefore one classic IIFE bundle (no code splitting) loaded
 * with a plain deferred `<script>`, and every asset URL is relative (`base: './'`).
 */
function classicScripts(): Plugin {
  return {
    name: 'viaucloudy:tv-classic-scripts',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler: (html) =>
        html
          .replace(/<script type="module" crossorigin src=/g, '<script defer src=')
          .replace(/<script type="module" src=/g, '<script defer src=')
          .replace(/<link rel="modulepreload"[^>]*>\s*/g, '')
          .replace(/ crossorigin(?=[ >])/g, ''),
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), classicScripts()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 5207,
    strictPort: true,
    host: process.env.HOST ?? '127.0.0.1',
    // Optional same-origin API for development (`TV_API_PROXY=http://localhost:4207 pnpm dev`, then enter
    // http://localhost:5207 as the server): no CORS involved. Installed TV apps always talk to the server directly.
    proxy: process.env.TV_API_PROXY ? { '/api': { target: process.env.TV_API_PROXY, changeOrigin: true } } : undefined,
  },
  preview: { port: 5207, strictPort: true },
  build: {
    target: TARGET,
    cssTarget: TARGET,
    outDir: 'dist',
    emptyOutDir: true,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 1600,
    rolldownOptions: {
      output: {
        format: 'iife',
        codeSplitting: false,
        entryFileNames: 'assets/app-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
