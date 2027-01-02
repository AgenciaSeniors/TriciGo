// ============================================================
// Screen tests — the vitest project that renders whole screens of the React
// Native apps (apps/client, apps/driver) into jsdom.
//
// What a screen test runs for real: the screen file, its own hooks and stores,
// @tricigo/ui, @tricigo/api, @tricigo/utils and i18n in Spanish. What it does
// not: the native side. `react-native` is react-native-web (./react-native.ts),
// the Expo modules are the stand-ins in ./stubs, and the backend is a fake
// fetch behind a real supabase-js client (./fakeSupabase.ts).
//
// A test file is `src/screens/__tests__/<name>.screen.test.tsx`; the project runs
// every `src/**/*.test.tsx`. Usage, in an app's vitest.config.ts:
//   projects: [unitProject, nativeScreenProject(appRoot)]
//
// Plain JavaScript on purpose, with its types in ./config.d.mts: vitest loads an
// app's vitest.config.ts with Node itself, and Node 20 (CI) cannot run a .ts file
// imported from a package. Everything else in this package goes through vite and
// stays TypeScript.
// ============================================================

import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

/** Time budget of one screen test; see the comment where the projects use it. */
export const SCREEN_TEST_TIMEOUT_MS = 30_000;

/** Clears the app variables a developer's shell may hold; see tools/vitest/isolate-env.ts. */
const ISOLATE_ENV_SETUP = here('../../../tools/vitest/isolate-env.setup.ts');

// Native-only modules a screen imports, and the stand-in each one gets.
const NATIVE_STUBS = {
  'react-native': here('./react-native.ts'),
  'expo-router': here('./stubs/expo-router.ts'),
  '@expo/vector-icons': here('./stubs/vector-icons.tsx'),
  'expo-linear-gradient': here('./stubs/linear-gradient.tsx'),
  'react-native-safe-area-context': here('./stubs/safe-area-context.tsx'),
  'react-native-toast-message': here('./stubs/toast-message.ts'),
  '@react-native-async-storage/async-storage': here('./stubs/async-storage.ts'),
  nativewind: here('./stubs/nativewind.ts'),
  'expo-image': here('./stubs/expo-image.tsx'),
  'expo-web-browser': here('./stubs/expo-web-browser.ts'),
  'expo-apple-authentication': here('./stubs/expo-apple-authentication.ts'),
  'expo-secure-store': here('./stubs/expo-secure-store.ts'),
  'expo-device': here('./stubs/expo-device.ts'),
  'expo-constants': here('./stubs/expo-constants.ts'),
  'expo-image-picker': here('./stubs/expo-image-picker.ts'),
  'expo-document-picker': here('./stubs/expo-document-picker.ts'),
  'expo-image-manipulator': here('./stubs/expo-image-manipulator.ts'),
  'expo-notifications': here('./stubs/expo-notifications.ts'),
  'expo-location': here('./stubs/expo-location.ts'),
  'expo-audio': here('./stubs/expo-audio.ts'),
  'expo-clipboard': here('./stubs/expo-clipboard.ts'),
  'expo-print': here('./stubs/expo-print.ts'),
  'expo-sharing': here('./stubs/expo-sharing.ts'),
  '@react-native-community/netinfo': here('./stubs/netinfo.ts'),
  '@react-native-community/datetimepicker': here('./stubs/datetimepicker.tsx'),
  '@gorhom/bottom-sheet': here('./stubs/gorhom-bottom-sheet.tsx'),
  'react-native-gesture-handler': here('./stubs/gesture-handler.tsx'),
  'expo-file-system': here('./stubs/expo-file-system.ts'),
  'expo-file-system/legacy': here('./stubs/expo-file-system.ts'),
  '@sentry/react-native': here('./stubs/sentry-react-native.ts'),
  'react-native-svg': here('./stubs/react-native-svg.tsx'),
  'react-native-reanimated': here('./stubs/react-native-reanimated.ts'),
};

/**
 * `require('../../assets/x.png')` is how a React Native screen loads an image.
 * Metro resolves it to an asset id; here it becomes an object with the path, so
 * an <Image> renders without loading a binary file as JavaScript.
 */
/** @returns {import('vitest/config').Plugin} */
export function assetRequirePlugin() {
  const ASSET = /\brequire\(\s*(['"])([^'"]+\.(?:png|jpe?g|gif|webp|bmp|svg|ttf|otf|mp3|wav|mp4|lottie|json))\1\s*\)/g;
  return {
    name: 'tricigo-screen-test-asset-require',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('node_modules') || !/\.[jt]sx?$/.test(id.split('?')[0])) return null;
      if (!ASSET.test(code)) return null;
      ASSET.lastIndex = 0;
      return { code: code.replace(ASSET, (_m, _q, path) => `({ uri: ${JSON.stringify(path)} })`), map: null };
    },
  };
}

/** @param {string} appSrc @returns {import('vitest/config').TestProjectInlineConfiguration} */
export function nativeScreenProject(appSrc) {
  return {
    plugins: [assetRequirePlugin()],
    resolve: {
      alias: [
        { find: '@', replacement: appSrc },
        ...Object.entries(NATIVE_STUBS).map(([find, replacement]) => ({
          find: new RegExp(`^${find.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`),
          replacement,
        })),
      ],
      dedupe: ['react', 'react-dom'],
    },
    define: {
      __DEV__: 'false',
    },
    test: {
      name: 'screens',
      globals: true,
      environment: 'jsdom',
      // A process per file, not worker threads: a test that moves the phone's time zone
      // (setDeviceTimeZone, timeZone.mjs) needs process.env.TZ to reach Date, and in a
      // worker thread it does not.
      pool: 'forks',
      // Every .test.tsx: the unit project of the apps takes .test.ts, so a .tsx test
      // named any other way would run nowhere.
      include: ['src/**/*.test.tsx'],
      setupFiles: [ISOLATE_ENV_SETUP, here('./setup-native.ts')],
      // 30 s per test, not vitest's 5 s: a whole screen mounts in well under a second
      // alone, but with the suite and other checks loading the machine one passed 5 s
      // (TG-156: cancelTripSheet and onboardingForm on the Windows review PC).
      testTimeout: SCREEN_TEST_TIMEOUT_MS,
    },
  };
}
