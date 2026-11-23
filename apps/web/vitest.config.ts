import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// The web app had no test setup. This one mounts real pages with react-dom in
// jsdom (each test file opts in with `// @vitest-environment jsdom`) and mocks
// what talks to the network: @tricigo/api, next/navigation, next/link.
export default defineConfig({
  // The Next tsconfig says `jsx: preserve` (Next compiles it); here it has to
  // compile, with the automatic runtime the pages are written for.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
});
