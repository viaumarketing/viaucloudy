import { defineConfig } from 'vitest/config';

// Unit tests for the app's pure logic and the expo-video PlayerAdapter (no React Native runtime needed:
// modules under test import React Native / Expo packages as types only).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    restoreMocks: true,
  },
});
