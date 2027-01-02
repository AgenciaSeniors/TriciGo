// ============================================================
// Screen tests — the vitest config for the Next.js apps (apps/web, apps/admin):
// a page rendered into jsdom with react-dom, as in the browser.
//
// The page, @tricigo/api (behind the fake backend in ./fakeSupabase.ts),
// @tricigo/utils and i18n in Spanish run for real. What Next.js provides
// (next/navigation, next/link) and the app's own providers are mocked in each
// test with vi.mock: what a page needs from them differs from page to page.
//
// A screen test is `src/screens/__tests__/<name>.screen.test.tsx`; the config runs
// every `src/**/*.test.{ts,tsx}` of the app. Usage, in the app's vitest.config.ts:
//   export default defineConfig(webScreenConfig(src));
//
// Plain JavaScript on purpose, with its types in ./web.d.mts: see ./config.mjs.
// ============================================================

import { fileURLToPath } from 'node:url';

import { SCREEN_TEST_TIMEOUT_MS } from './config.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

/** @param {string} appSrc @returns {import('vitest/config').ViteUserConfig} */
export function webScreenConfig(appSrc) {
  return {
    // The apps' tsconfig has "jsx": "preserve" for Next.js; the test has to
    // compile JSX itself.
    oxc: { jsx: { runtime: 'automatic' } },
    resolve: {
      alias: { '@': appSrc },
      dedupe: ['react', 'react-dom'],
    },
    test: {
      name: 'screens',
      globals: true,
      environment: 'jsdom',
      // Every test of the app, not only the screens: the web and the panel have no
      // other vitest project, so a test the include missed would run nowhere.
      include: ['src/**/*.test.{ts,tsx}'],
      setupFiles: [here('../../../tools/vitest/isolate-env.setup.ts'), here('./setup-web.ts')],
      // Same budget as the native screens (config.mjs).
      testTimeout: SCREEN_TEST_TIMEOUT_MS,
    },
  };
}
