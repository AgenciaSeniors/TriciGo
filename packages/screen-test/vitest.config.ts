import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { nativeScreenProject } from './src/config.mjs';

// The harness's own tests: what every screen test relies on between tests
// (storage emptied, route params reset, spies cleared). They run under the same
// project the apps use, so they test the setup the apps get. The translation
// key scanner's tests (*.test.ts) run in Node: they only read source text.
const project = nativeScreenProject(fileURLToPath(new URL('./src', import.meta.url)));

export default defineConfig({
  test: {
    projects: [
      { ...project, test: { ...project.test, name: 'screen-test', include: ['src/__tests__/*.test.tsx'] } },
      { test: { name: 'unit', include: ['src/__tests__/*.test.ts'] } },
    ],
  },
});
