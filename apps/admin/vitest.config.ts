import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { webScreenConfig } from '@tricigo/screen-test/web';

const src = fileURLToPath(new URL('./src', import.meta.url));
const screens = webScreenConfig(src);

// Two projects. `screens`: every src/**/*.test.{ts,tsx}, pages rendered into jsdom included (see
// packages/screen-test/src/web.mjs). `browser`: the shared components in a real Chromium, with the
// panel's own CSS, for what jsdom cannot tell: what fits, and what the Tab key does.
export default defineConfig({
  test: {
    projects: [
      { ...screens, test: { ...screens.test, exclude: ['**/node_modules/**', 'src/browser/**'] } },
      {
        test: {
          name: 'browser',
          environment: 'node',
          include: ['src/browser/*.browser.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 120_000,
          // Pages of one browser: they wait more than they work.
          maxConcurrency: 4,
        },
      },
    ],
  },
});
