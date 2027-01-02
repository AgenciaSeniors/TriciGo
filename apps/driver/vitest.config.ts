import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { nativeScreenProject } from '@tricigo/screen-test/native';

const src = fileURLToPath(new URL('./src', import.meta.url));

// Two projects. `unit`: plain-TypeScript modules and hooks (*.test.ts), as before:
// the offline queues and services, where a silent bug is most expensive.
// `screens`: whole screens rendered into jsdom (*.test.tsx), with
// react-native as react-native-web and the Expo modules stubbed; see
// packages/screen-test/src/config.mjs. Screens live in app/, where expo-router turns
// every file into a route, so their tests live in src/screens/__tests__.
export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        // As in a release build, and as the screens project does: the debug logs
        // behind __DEV__ stay off (src/__tests__/devOnlyConsoleLogs.test.ts).
        define: {
          __DEV__: 'false',
        },
        test: {
          name: 'unit',
          globals: true,
          // plugins/ too: the config plugins only run during prebuild, so a bug there shows
          // up as a broken APK instead of a failing test.
          include: ['src/**/*.test.ts', 'plugins/**/*.test.ts'],
          // Every test file starts from the empty environment CI has (tools/vitest/isolate-env.ts).
          setupFiles: [fileURLToPath(new URL('../../tools/vitest/isolate-env.setup.ts', import.meta.url))],
        },
      },
      nativeScreenProject(src),
    ],
  },
  resolve: {
    alias: {
      '@': src,
    },
  },
});
