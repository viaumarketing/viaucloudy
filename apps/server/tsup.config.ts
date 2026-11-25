import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  sourcemap: true,
  clean: true,
  splitting: false,
  // Bundle workspace packages (they ship TypeScript source); keep real npm deps external.
  noExternal: [/^@viaucloudy\//],
});
