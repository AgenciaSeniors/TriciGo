// What NativeWind does on the web: `className` of a React Native component becomes a style that
// react-native-web prints as classes. The Tailwind of the app is compiled apart (vite.config.mjs).
import * as jsxRuntime from 'react/jsx-runtime';
import * as RNW from 'react-native-web';

const NATIVE = new Set<unknown>([
  RNW.View, RNW.Text, RNW.Pressable, RNW.Image, RNW.TextInput, RNW.ScrollView, RNW.FlatList, RNW.TouchableOpacity, RNW.ActivityIndicator,
  RNW.Animated.View, RNW.Animated.Text, RNW.Animated.Image, RNW.Animated.ScrollView, RNW.KeyboardAvoidingView, RNW.SafeAreaView,
]);

type Factory = (type: unknown, props: Record<string, unknown>, key?: unknown) => unknown;
const styled = (factory: Factory): Factory => (type, props, key) => {
  if (typeof props?.className !== 'string' || !NATIVE.has(type)) return factory(type, props, key);
  const { className, style, ...rest } = props as Record<string, unknown> & { className: string };
  const classes = { $$css: true, [className]: className };
  const both = typeof style === 'function'
    ? (state: unknown) => [classes, (style as (s: unknown) => unknown)(state)]
    : [classes, style];
  return factory(type, { ...rest, style: both }, key);
};

export const Fragment = jsxRuntime.Fragment;
export const jsx = styled(jsxRuntime.jsx as unknown as Factory);
export const jsxs = styled(jsxRuntime.jsxs as unknown as Factory);
