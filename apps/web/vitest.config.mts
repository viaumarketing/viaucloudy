import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'jsdom',
    // Load the development builds of dependencies (as `next dev` does), so Radix's dev-only checks — e.g. a
    // component switching from uncontrolled to controlled — warn in tests too.
    execArgv: ['--conditions=development'],
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'],
    setupFiles: ['./test/setup.ts'],
    restoreMocks: true,
    css: false,
  },
});
