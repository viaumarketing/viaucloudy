import { defineConfig } from 'vitest/config';

/** Unit tests of the TV app's pure logic (focus, navigation, remote, keyboard, player adapter): Node, no RN. */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    restoreMocks: true,
  },
});
