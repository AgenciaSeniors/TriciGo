// Stand-ins for React Native, expo-router and @tricigo/ui, so a whole tab
// screen can be mounted with react-dom in jsdom. There is no React Native
// renderer in this repo: these keep what a test reads (children, text, the
// onPress handlers, the list rows) and drop every native-only prop.
//
// The test owns the focus: `useFocusEffect` runs its callback on mount, like
// a tab that opens focused, and `focusScreen()` runs it again, like coming
// back to the tab. `appComesToForeground()` fires the AppState listeners.

import { createElement, Fragment, isValidElement, useEffect, type ComponentType, type ReactNode } from 'react';
import { vi } from 'vitest';

type Props = Record<string, unknown> & { children?: unknown };

const focusCallbacks = new Set<() => unknown>();
const appStateListeners = new Set<(state: string) => void>();

export function focusScreen(): void {
  for (const cb of [...focusCallbacks]) cb();
}

export function appComesToForeground(): void {
  for (const listener of [...appStateListeners]) listener('active');
}

export function resetScreenStubs(): void {
  focusCallbacks.clear();
  appStateListeners.clear();
}

function slot(value: unknown): ReactNode {
  if (value == null || value === false) return null;
  if (isValidElement(value)) return value;
  if (typeof value === 'function') return createElement(value as ComponentType);
  return value as ReactNode;
}

/** A host element that keeps its children and its press handler. */
export function stub(tag = 'div', testId?: string) {
  return function Stub(props: Props) {
    const children =
      typeof props.children === 'function'
        ? (props.children as (state: { pressed: boolean }) => ReactNode)({ pressed: false })
        : (props.children as ReactNode);
    const dom: Record<string, unknown> = {};
    if (typeof props.onPress === 'function') dom.onClick = props.onPress;
    if (testId) dom['data-testid'] = testId;
    return createElement(tag, dom, children);
  };
}

function FlatList(props: Props) {
  const data = (props.data as unknown[] | undefined) ?? [];
  const renderItem = props.renderItem as (info: { item: unknown; index: number }) => ReactNode;
  const keyOf = props.keyExtractor as ((item: unknown, index: number) => string) | undefined;
  return createElement(
    'div',
    null,
    slot(props.ListHeaderComponent),
    data.length === 0
      ? slot(props.ListEmptyComponent)
      : data.map((item, index) =>
          createElement(Fragment, { key: keyOf ? keyOf(item, index) : index }, renderItem({ item, index })),
        ),
    slot(props.ListFooterComponent),
    // Stands for scrolling to the end of the list.
    typeof props.onEndReached === 'function'
      ? createElement('button', { onClick: () => (props.onEndReached as () => void)() }, 'end-reached')
      : null,
    // Stands for pulling the list down.
    pullToRefresh(props.refreshControl),
  );
}

function pullToRefresh(control: unknown): ReactNode {
  if (!isValidElement(control)) return null;
  const onRefresh = (control.props as { onRefresh?: () => void }).onRefresh;
  return typeof onRefresh === 'function' ? createElement('button', { onClick: () => onRefresh() }, 'pull-to-refresh') : null;
}

export const reactNativeStub = {
  View: stub(),
  Text: stub('span'),
  Pressable: stub(),
  TouchableOpacity: stub(),
  Image: stub(),
  ScrollView: stub(),
  FlatList,
  RefreshControl: stub(),
  ActivityIndicator: stub(),
  TextInput: stub(),
  Alert: { alert: vi.fn() },
  Linking: { openURL: vi.fn(async () => undefined) },
  StyleSheet: {
    create: <T,>(styles: T): T => styles,
    flatten: <T,>(style: T): T => style,
    hairlineWidth: 1,
    absoluteFill: {},
    absoluteFillObject: {},
  },
  Platform: {
    OS: 'android',
    select: (options: Record<string, unknown>) => options.android ?? options.native ?? options.default,
  },
  AppState: {
    currentState: 'active',
    addEventListener: (_type: string, listener: (state: string) => void) => {
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) };
    },
  },
  Dimensions: { get: () => ({ width: 360, height: 800, scale: 2, fontScale: 1 }) },
  useColorScheme: () => 'light',
  useWindowDimensions: () => ({ width: 360, height: 800, scale: 2, fontScale: 1 }),
};

export const expoRouterStub = {
  router: { push: vi.fn(), back: vi.fn(), replace: vi.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect(callback: () => unknown) {
    useEffect(() => {
      focusCallbacks.add(callback);
      const cleanup = callback();
      return () => {
        focusCallbacks.delete(callback);
        if (typeof cleanup === 'function') (cleanup as () => void)();
      };
    }, [callback]);
  },
};

/** A Button that shows its title and runs onPress on click. */
export function ButtonStub(props: Props) {
  return createElement('button', { onClick: props.onPress as () => void }, props.title as ReactNode);
}

/** A BottomSheet that renders its content only while it is open. */
export function BottomSheetStub(props: Props) {
  return props.visible ? createElement('div', null, props.children as ReactNode, props.footer as ReactNode) : null;
}

/** EmptyState: its title, and its button when it has one. */
export function StateStub(props: Props) {
  const action = props.action as { label: string; onPress: () => void } | undefined;
  return createElement(
    'div',
    null,
    createElement('p', null, props.title as ReactNode),
    action ? createElement('button', { onClick: () => action.onPress() }, action.label) : null,
  );
}

/** ErrorState: the title, plus its retry button when it has one. */
export function ErrorStateStub(props: Props) {
  const onRetry = props.onRetry as (() => void) | undefined;
  return createElement(
    'div',
    null,
    createElement('p', null, props.title as ReactNode),
    onRetry ? createElement('button', { onClick: () => onRetry() }, (props.retryLabel as ReactNode) ?? 'Reintentar') : null,
  );
}

const passiveToken = new Proxy({}, { get: () => '#000000' });
/** useTokens(): every token group answers with a colour. */
export const tokensStub = new Proxy({}, { get: (_target, key) => (key === 'line' ? '#cccccc' : passiveToken) });

/** The Spanish defaultValue, or the key: enough to find a text on screen. */
export function tStub(key: string, options?: { defaultValue?: string }): string {
  return options?.defaultValue ?? key;
}
export const i18nStub = { useTranslation: () => ({ t: tStub, i18n: { language: 'es' } }) };

export const USER_ID = 'rider-1';
// With a phone, as every rider who got past the login: a recharge starts with its country (TG-491).
const authState = { user: { id: USER_ID, phone: '+5350000001' } };
export const authStoreStub = {
  useAuthStore: Object.assign(<T,>(select: (state: typeof authState) => T): T => select(authState), {
    getState: () => authState,
  }),
};
export const themeStoreStub = {
  useThemeStore: <T,>(select: (state: { resolvedScheme: string }) => T): T => select({ resolvedScheme: 'light' }),
};
