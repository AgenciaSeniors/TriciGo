// ============================================================
// Test support: the color scheme of one phone, as react-native and NativeWind
// read it.
//
// On a phone NativeWind has no scheme of its own. Its useColorScheme and its
// `dark:` classes read react-native's Appearance, and its setColorScheme, which
// app/_layout.tsx calls with the theme store's scheme, writes it. So a screen that
// takes its page from react-native's useColorScheme and a shared component that
// follows NativeWind get the same answer, and a test that sets one without the
// other draws a screen no driver can see (TG-101).
//
// This runs NativeWind's own code (react-native-css-interop) over an Appearance
// that behaves like the one of React Native 0.83: setColorScheme changes what
// getColorScheme answers at once and asks the phone, and the `change` event, which
// is what NativeWind waits for, comes when the phone has switched. The two differ
// only in between (and while the app is not in front: NativeWind skips the event
// then and reads Appearance again when the app comes back).
//
// Use from a test:
//   vi.mock('react-native', async (orig) => ({
//     ...(await orig()), ...(await import('./support/phoneAppearance')).reactNative }));
//   vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);
// ============================================================

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { useSyncExternalStore } from 'react';
import type { Scheme } from './nativewindColors';

type ChangeListener = (state: { colorScheme: Scheme }) => void;

/** The part of css-interop's observable this uses: `run` is called on a change. */
interface InteropColorScheme {
  get(effect?: { run: () => void; dependencies: Set<() => void> }): Scheme;
  set(scheme: Scheme | 'system'): void;
}

const INTEROP_FILE = createRequire(import.meta.url).resolve(
  'react-native-css-interop/dist/runtime/native/appearance-observables.js',
);

const listeners = new Set<ChangeListener>();
let setting: Scheme = 'light';
let override: Scheme | null = null;
let answer: Scheme = 'light';
let interop: InteropColorScheme;

const Appearance = {
  getColorScheme: () => answer,
  setColorScheme(scheme: Scheme | null) {
    const before = override ?? setting;
    override = scheme;
    answer = scheme ?? setting;
    queueMicrotask(() => {
      const now = override ?? setting;
      if (now !== before) for (const listener of [...listeners]) listener({ colorScheme: now });
    });
  },
  addChangeListener(listener: ChangeListener) {
    listeners.add(listener);
    return { remove: () => void listeners.delete(listener) };
  },
};

/** Loads css-interop's scheme code as an app start does, over the Appearance above. */
function loadInterop(): InteropColorScheme {
  const native = {
    Appearance,
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
    AccessibilityInfo: { isReduceMotionEnabled: () => undefined, addEventListener: () => undefined },
  };
  const requireFrom = createRequire(INTEROP_FILE);
  const exports = {} as { colorScheme: InteropColorScheme };
  // NODE_ENV=test makes css-interop keep a scheme of its own, which no phone does.
  new Function('require', 'exports', 'process', readFileSync(INTEROP_FILE, 'utf8'))(
    (id: string) => (id === 'react-native' ? native : requireFrom(id)),
    exports,
    { env: { NODE_ENV: 'production' } },
  );
  return exports.colorScheme;
}

/** A phone set to `scheme` on which the app has just started. */
export function startPhone(scheme: Scheme): void {
  listeners.clear();
  setting = scheme;
  override = null;
  answer = scheme;
  interop = loadInterop();
}

/**
 * The state the Android emulator showed with a dark theme saved by an older
 * build (TG-358): Appearance.getColorScheme() answers the phone's own scheme
 * again while NativeWind keeps the scheme it last heard in a `change` event,
 * because no event follows. How the phone gets there is not pinned down; this
 * only puts the two libraries in the disagreement that was measured.
 */
export function appearanceForgetsAppScheme(): void {
  override = null;
  answer = setting;
}

/** What each library answers now. */
export function schemes() {
  return { reactNative: Appearance.getColorScheme(), nativewind: interop.get() };
}

function subscribeToInterop(run: () => void) {
  const effect = { run, dependencies: new Set<() => void>() };
  interop.get(effect);
  return () => effect.dependencies.forEach((unsubscribe) => unsubscribe());
}

/** For the mock of `react-native`. */
export const reactNative = {
  Appearance,
  useColorScheme: () =>
    useSyncExternalStore((onChange) => Appearance.addChangeListener(onChange).remove, Appearance.getColorScheme),
};

/** The mock of `nativewind`. */
export const nativewind = {
  useColorScheme: () => ({
    colorScheme: useSyncExternalStore(subscribeToInterop, () => interop.get()),
    setColorScheme: (scheme: Scheme | 'system') => interop.set(scheme),
    toggleColorScheme: () => interop.set(interop.get() === 'light' ? 'dark' : 'light'),
  }),
  cssInterop: <T,>(component: T) => component,
  remapProps: <T,>(component: T) => component,
  vars: (v: Record<string, string>) => v,
};

startPhone('light');
