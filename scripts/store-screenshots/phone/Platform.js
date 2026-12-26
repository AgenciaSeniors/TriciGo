// What the apps read as `Platform`: a phone, not a browser. iOS, because its shadows are the ones a
// browser can draw; the screens of the store pictures are the same on Android.
import RNWPlatform from 'react-native-web/dist/exports/Platform';

export default {
  ...RNWPlatform,
  OS: 'ios',
  Version: '18.0',
  isPad: false,
  isTV: false,
  select: (spec) => ('ios' in spec ? spec.ios : 'native' in spec ? spec.native : spec.default),
};
