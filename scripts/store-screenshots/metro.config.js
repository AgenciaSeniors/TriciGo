// The apps, compiled for a browser but taking the branches of a phone. Nothing in apps/ changes: Expo
// reads this file through EXPO_OVERRIDE_METRO_CONFIG (see build.mjs). It adds to the app's own config:
//   - our code gets phone/react-native.js, where Platform.OS is a phone's;
//   - the native modules a browser lacks get a stand-in from phone/.
const path = require('path');

const root = path.resolve(__dirname, '../..');
const app = process.env.CAPTURE_APP;
if (!['client', 'driver'].includes(app)) throw new Error('CAPTURE_APP must be client or driver');
const config = require(path.join(root, 'apps', app, 'metro.config.js'));

const phone = (file) => ({ type: 'sourceFile', filePath: path.join(__dirname, 'phone', file) });
const STAND_INS = {
  '@rnmapbox/maps': 'mapbox.js',
  'expo-secure-store': 'secure-store.js',
  'expo-task-manager': 'task-manager.js',
  'expo-notifications': 'notifications.js',
  '@sentry/react-native': 'sentry.js',
};

config.watchFolders = [...(config.watchFolders ?? []), __dirname];
const next = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  const from = context.originModulePath;
  const ours = !/[\\/]node_modules[\\/]/.test(from);
  if (platform === 'web') {
    if (STAND_INS[name]) return phone(STAND_INS[name]);
    // The QR reader's chunk is called index.js, like the driver's entry, and took its place.
    if (name.startsWith('barcode-detector')) return { type: 'empty' };
    if (ours && !from.startsWith(path.join(__dirname, 'phone'))) {
      // babel-preset-expo has already turned `import { X } from 'react-native'` into one file per
      // export, or into the index for what a browser does not have.
      if (name === 'react-native' || /^react-native-web(\/dist\/(cjs\/)?index)?$/.test(name)) return phone('react-native.js');
      const one = /^react-native-web\/dist\/(?:cjs\/)?exports\/(AccessibilityInfo|Alert|Animated|Appearance|AppState|BackHandler|Platform|UIManager|findNodeHandle)$/.exec(name);
      if (one) return phone(`${one[1]}.js`);
      if (name === 'expo-linear-gradient') return phone('linear-gradient.js');
      if (name === 'react-native-safe-area-context') return phone('safe-area-context.js');
    }
  }
  return next(context, name, platform);
};

module.exports = config;
