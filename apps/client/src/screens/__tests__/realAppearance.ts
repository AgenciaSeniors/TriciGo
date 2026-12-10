// ============================================================
// The installed React Native Appearance and NativeWind color scheme, over a
// phone made up here (TG-93).
//
// What "Automático" has to get right is between those two: which value stops
// forcing a scheme, what each one answers after that, and when. A fake of them
// would repeat our idea of it, so this runs their own files. Only the native
// side is made up, from Android's AppearanceModule.kt: it takes only strings,
// applies them later (on the UI thread) and sends an event when the scheme in
// use changes.
// ============================================================

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

type Scheme = 'light' | 'dark';
type Listener = (event: { colorScheme: Scheme }) => void;

const nodeRequire = createRequire(import.meta.url);

class Emitter {
  private listeners = new Map<string, Set<Listener>>();
  addListener(name: string, listener: Listener) {
    const set = this.listeners.get(name) ?? new Set<Listener>();
    this.listeners.set(name, set.add(listener));
    return { remove: () => void set.delete(listener) };
  }
  emit(name: string, event: { colorScheme: Scheme }) {
    for (const listener of [...(this.listeners.get(name) ?? [])]) listener(event);
  }
}

export const DeviceEventEmitter = new Emitter();

/** The phone: what the person has in the system settings, and what the app forces. */
export const phone = {
  system: 'light' as Scheme,
  override: null as Scheme | null,
  /** The scheme in use, as the native module reports it. */
  inUse: 'light' as Scheme,
  uiThread: [] as (() => void)[],
  start(system: Scheme) {
    Object.assign(phone, { system, override: null, inUse: system, uiThread: [] });
  },
  /** The person changes the appearance in the system settings. */
  change(system: Scheme) {
    phone.system = system;
    phone.configure();
  },
  configure() {
    const next = phone.override ?? phone.system;
    if (next === phone.inUse) return;
    phone.inUse = next;
    DeviceEventEmitter.emit('appearanceChanged', { colorScheme: next });
  },
  /** Lets the UI thread do what JavaScript asked for. */
  settle() {
    while (phone.uiThread.length) phone.uiThread.shift()!();
  },
};

const FROM_JS: Record<string, Scheme | null> = { light: 'light', dark: 'dark', unspecified: null };

export const NativeAppearance = {
  getColorScheme: () => phone.inUse,
  setColorScheme(style: unknown) {
    if (typeof style !== 'string') throw new TypeError(`setColorScheme(style: String) got ${String(style)}`);
    phone.uiThread.push(() => {
      if (!(style in FROM_JS)) return;
      phone.override = FROM_JS[style]!;
      phone.configure();
    });
  },
};

const appStateListeners = new Set<(state: string) => void>();
const AppState = {
  currentState: 'active',
  addEventListener(_type: string, listener: (state: string) => void) {
    appStateListeners.add(listener);
    return { remove: () => void appStateListeners.delete(listener) };
  },
};

/** The person leaves the app and comes back: NativeWind reads the scheme again. */
export function leaveAndComeBack() {
  for (const state of ['background', 'active']) {
    AppState.currentState = state;
    for (const listener of [...appStateListeners]) listener(state);
  }
}

/** Runs an installed file with the modules given here, and nothing else. */
function load(path: string, code: string, modules: Record<string, unknown>) {
  const module = { exports: {} as Record<string, unknown> };
  const requireHere = (id: string) => {
    if (!(id in modules)) throw new Error(`${path} now imports ${id}: give it one here`);
    return modules[id];
  };
  // NativeWind takes a shortcut when NODE_ENV is "test". Not here: we want what runs on a phone.
  new Function('require', 'module', 'exports', 'process', code)(requireHere, module, module.exports, {
    env: { NODE_ENV: 'production' },
  });
  return module.exports;
}

const installed = (path: string) => readFileSync(nodeRequire.resolve(path), 'utf8');
const asDefault = (value: unknown) => ({ __esModule: true, default: value });

const APPEARANCE = 'react-native/Libraries/Utilities/Appearance.js';
// React Native ships Flow. These come with babel-preset-expo.
const { transformSync } = nodeRequire('@babel/core') as {
  transformSync(code: string, options: object): { code: string };
};
export const Appearance = load(
  APPEARANCE,
  transformSync(installed(APPEARANCE), {
    babelrc: false,
    configFile: false,
    plugins: [
      nodeRequire.resolve('@babel/plugin-transform-flow-strip-types'),
      nodeRequire.resolve('@babel/plugin-transform-modules-commonjs'),
    ],
  }).code,
  {
    './NativeAppearance': asDefault(NativeAppearance),
    '../vendor/emitter/EventEmitter': asDefault(Emitter),
    // On a phone, a NativeEventEmitter listens on DeviceEventEmitter.
    '../EventEmitter/NativeEventEmitter': asDefault(
      class {
        addListener(name: string, listener: Listener) {
          return DeviceEventEmitter.addListener(name, listener);
        }
      },
    ),
  },
) as unknown as {
  getColorScheme(): string | null;
  setColorScheme(scheme: string): void;
  addChangeListener(listener: Listener): { remove(): void };
};

const OBSERVABLE = 'react-native-css-interop/dist/runtime/observable.js';
const COLOR_SCHEME = 'react-native-css-interop/dist/runtime/native/appearance-observables.js';
type NativeWindScheme = { get(): string; set(scheme: 'light' | 'dark' | 'system'): void };
let loaded: NativeWindScheme | null = null;

/** The app starts on a phone with this appearance. NativeWind reads it when it loads, so the phone comes first. */
export function startOn(system: Scheme) {
  phone.start(system);
  loaded = load(COLOR_SCHEME, installed(COLOR_SCHEME), {
    'react-native': {
      Appearance,
      AppState,
      AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => undefined },
    },
    '../../shared': { INTERNAL_RESET: Symbol('reset') },
    '../observable': load(OBSERVABLE, installed(OBSERVABLE), {}),
  }).colorScheme as NativeWindScheme;
}

/** What `useColorScheme` of NativeWind reads and sets. */
export const nativewind: NativeWindScheme = {
  get: () => loaded!.get(),
  set: (scheme) => loaded!.set(scheme),
};
