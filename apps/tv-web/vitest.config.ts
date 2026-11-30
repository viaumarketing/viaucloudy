import { defineConfig } from 'vitest/config';

/** Unit tests: pure logic in Node, focus flows and the player adapter in jsdom (per-file `@vitest-environment`). */
export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify('test') },
  test: {
    environment: 'node',
    include: ['test/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});
