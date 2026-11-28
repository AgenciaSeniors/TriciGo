import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { webScreenConfig } from '@tricigo/screen-test/web';

// Screen tests: pages rendered into jsdom (src/**/*.screen.test.tsx). See
// packages/screen-test/src/web.ts.
export default defineConfig(webScreenConfig(fileURLToPath(new URL('./src', import.meta.url))));
