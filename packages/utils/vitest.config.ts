import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.test.ts'],
    // Every test file starts from the empty environment CI has (tools/vitest/isolate-env.ts).
    setupFiles: [fileURLToPath(new URL('../../tools/vitest/isolate-env.setup.ts', import.meta.url))],
  },
});
