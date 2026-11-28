// ============================================================
// Screen tests — the vitest config for the Next.js apps (apps/web, apps/admin):
// a page rendered into jsdom with react-dom, as in the browser.
//
// The page, @tricigo/api (behind the fake backend in ./fakeSupabase.ts),
// @tricigo/utils and i18n in Spanish run for real. What Next.js provides
// (next/navigation, next/link) and the app's own providers are mocked in each
// test with vi.mock: what a page needs from them differs from page to page.
//
// A test file is `src/**/*.screen.test.tsx`. Usage, in the app's vitest.config.ts:
//   export default defineConfig(webScreenConfig(src));
// ============================================================

import { fileURLToPath } from 'node:url';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export function webScreenConfig(appSrc: string) {
  return {
    // The apps' tsconfig has "jsx": "preserve" for Next.js; the test has to
    // compile JSX itself.
    oxc: { jsx: { runtime: 'automatic' as const } },
    resolve: {
      alias: { '@': appSrc },
      dedupe: ['react', 'react-dom'],
    },
    test: {
      name: 'screens',
      globals: true,
      environment: 'jsdom' as const,
      include: ['src/**/*.screen.test.tsx'],
      setupFiles: [here('./setup-web.ts')],
    },
  };
}
