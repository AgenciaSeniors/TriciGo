import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { webScreenConfig } from '@tricigo/screen-test/web';

// Every src/**/*.test.{ts,tsx}, pages rendered into jsdom included. See
// packages/screen-test/src/web.mjs.
export default defineConfig(webScreenConfig(fileURLToPath(new URL('./src', import.meta.url))));
