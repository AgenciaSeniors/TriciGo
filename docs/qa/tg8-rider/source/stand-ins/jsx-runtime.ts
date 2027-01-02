// What NativeWind does on the web: `className` of a React Native component becomes a style that
// react-native-web prints as classes. The Tailwind of the app is compiled apart (vite.config.mjs).
import * as jsxRuntime from 'react/jsx-runtime';
import * as RNW from 'react-native-web';
import { SafeAreaView } from 'react-native-safe-area-context';

const NATIVE = new Set<unknown>([
  RNW.View, RNW.Text, RNW.Pressable, RNW.Image, RNW.TextInput, RNW.ScrollView, RNW.FlatList, RNW.TouchableOpacity, RNW.ActivityIndicator,
  RNW.Animated.View, RNW.Animated.Text, RNW.Animated.Image, RNW.Animated.ScrollView, RNW.KeyboardAvoidingView, SafeAreaView,
]);

/** ?letters=2: the phone's font size. The classes of Tailwind grow in vite.config.mjs; what a screen writes by hand, here. */
const LETTERS = Number(new URLSearchParams(location.search).get('letters') ?? 1);
const TEXTS = new Set<unknown>([RNW.Text, RNW.Animated.Text, RNW.TextInput]);
const grown = (props: Record<string, unknown>) => {
  const { fontSize, lineHeight } = (RNW.StyleSheet.flatten(props.style as never) ?? {}) as { fontSize?: number; lineHeight?: number };
  const by = Math.min(LETTERS, Number(props.maxFontSizeMultiplier ?? LETTERS));
  return {
    ...props,
    style: [props.style, fontSize != null && { fontSize: fontSize * by }, lineHeight != null && { lineHeight: lineHeight * by }, { '--letters': String(by) }],
  };
};

type Factory = (type: unknown, props: Record<string, unknown>, key?: unknown) => unknown;
const styled = (factory: Factory): Factory => (type, given, key) => {
  const props = LETTERS !== 1 && TEXTS.has(type) ? grown(given) : given;
  if (typeof props?.className !== 'string' || !NATIVE.has(type)) return factory(type, props, key);
  const { className, style, ...rest } = props as Record<string, unknown> & { className: string };
  const classes = { $$css: true, [className]: className };
  // On the phone `style` wins over every class: flattened, react-native-web prints it inline.
  const inline = (s: unknown) => ({ ...(RNW.StyleSheet.flatten(s as never) as object) });
  const both = typeof style === 'function'
    ? (state: unknown) => [classes, inline((style as (s: unknown) => unknown)(state))]
    : [classes, inline(style)];
  return factory(type, { ...rest, style: both }, key);
};

export const Fragment = jsxRuntime.Fragment;
export const jsx = styled(jsxRuntime.jsx as unknown as Factory);
export const jsxs = styled(jsxRuntime.jsxs as unknown as Factory);
