// Runs only the PostgREST rehearsal (rehearsal.test.ts) against a local PostgREST. Not part of
// `pnpm test`: it needs the disposable database and server that run.sh starts.
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    include: ['rehearsal.test.ts'],
    testTimeout: 120_000,
  },
});
