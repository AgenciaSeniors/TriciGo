import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { nativeScreenProject } from './src/config.mjs';

// The harness's own tests: what every screen test relies on between tests
// (storage emptied, route params reset, spies cleared). They run under the same
// project the apps use, so they test the setup the apps get.
const project = nativeScreenProject(fileURLToPath(new URL('./src', import.meta.url)));

export default defineConfig({
  ...project,
  test: { ...project.test, name: 'screen-test', include: ['src/__tests__/*.test.tsx'] },
});
