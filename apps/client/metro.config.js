const { getSentryExpoConfig } = require('@sentry/react-native/metro');
const { withNativeWind } = require('nativewind/metro');
const path = require('path');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');
const rootNodeModules = path.resolve(monorepoRoot, 'node_modules');

// Expo's default config plus Sentry's serializer, which writes a debug ID into every
// bundle and its source map. Sentry matches an error from an OTA bundle to the map that
// eas-update.yml uploads through that ID. Without it the stack traces arrive minified
// (TRICIGO-MOBILE-1B, -1C and -14 on 2026-12-04 were read from index.android.bundle
// line and column numbers).
const config = getSentryExpoConfig(projectRoot);

// Preserve Expo defaults and add monorepo paths
const defaultWatchFolders = config.watchFolders || [];
config.watchFolders = [
  ...defaultWatchFolders,
  path.resolve(monorepoRoot, 'packages'),
  rootNodeModules,
];

// Resolve modules from both app and monorepo root node_modules
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  rootNodeModules,
];

// Enable package.json "exports" field resolution
config.resolver.unstable_enablePackageExports = true;

// Stub native-only modules on web.
// - @rnmapbox/maps: requires mapbox-gl which isn't installed
// - React Native DevTools internal specs: RN 0.83 ships InitializeCore that
//   calls setUpReactDevTools → setUpFuseboxReactDevToolsDispatcher + reads
//   NativeReactDevToolsRuntimeSettingsModule (TurboModule specs). These
//   cause `__fbBatchedBridgeConfig is not set` at runtime boot on web
//   because web has no native bridge. Stubbing them is safe — they only
//   add devtools integration in __DEV__ that's redundant with React's
//   own React DevTools browser extension.
const originalResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web') {
    if (moduleName === '@rnmapbox/maps' || moduleName.startsWith('@rnmapbox/maps/')) {
      return { type: 'empty' };
    }
    if (
      moduleName.endsWith('/ReactDevToolsSettingsManager') ||
      moduleName.endsWith('/setUpReactDevTools') ||
      moduleName.endsWith('/setUpFuseboxReactDevToolsDispatcher') ||
      moduleName.includes('/rndevtools/specs/')
    ) {
      return { type: 'empty' };
    }
  }
  if (originalResolveRequest) {
    return originalResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = withNativeWind(config, { input: './global.css' });
