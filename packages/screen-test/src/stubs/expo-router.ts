// Screen tests — stand-in for expo-router. Navigation is recorded on `router`
// (vi.fn), and the route params a screen reads come from setSearchParams().
import { useEffect, type ReactNode } from 'react';
import { vi } from 'vitest';

let searchParams: Record<string, string | string[] | undefined> = {};

/** The params the next render of a screen reads with useLocalSearchParams(). */
export function setSearchParams(params: Record<string, string | string[] | undefined>): void {
  searchParams = { ...params };
}

export const router = {
  push: vi.fn(),
  replace: vi.fn(),
  navigate: vi.fn(),
  back: vi.fn(),
  dismiss: vi.fn(),
  dismissAll: vi.fn(),
  dismissTo: vi.fn(),
  setParams: vi.fn(),
  canGoBack: vi.fn(() => true),
};

/** What useNavigation() returns. isFocused: false plays a screen left open under another one. */
export const navigation = {
  isFocused: vi.fn(() => true),
  goBack: vi.fn(),
  setOptions: vi.fn(),
  addListener: vi.fn(() => () => {}),
};

export function useNavigation() {
  return navigation;
}

export function useRouter() {
  return router;
}

/** As in the real one, a param that the link repeats is another array in each render. */
export function useLocalSearchParams<T = Record<string, string>>(): T {
  return Object.fromEntries(Object.entries(searchParams).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value])) as T;
}

export const useGlobalSearchParams = useLocalSearchParams;

export function useSegments(): string[] {
  return [];
}

export function usePathname(): string {
  return '/';
}

// The focus callbacks of the screens on screen, for refocusScreens().
const focusEffects = new Set<() => void | (() => void)>();

// The screen is always focused in a test: run the callback like an effect.
export function useFocusEffect(effect: () => void | (() => void)): void {
  useEffect(() => {
    const cleanup = effect();
    focusEffects.add(effect);
    return () => {
      focusEffects.delete(effect);
      if (typeof cleanup === 'function') cleanup();
    };
  }, [effect]);
}

/**
 * Runs the focus callbacks of the mounted screens again, as when the person comes back to a
 * screen from another one. Wrap it in act() (or follow it with flush()).
 */
export function refocusScreens(): void {
  for (const effect of [...focusEffects]) effect();
}

export function Link({ children }: { children?: ReactNode }) {
  return children ?? null;
}

export function Redirect() {
  return null;
}

export const Stack = Object.assign(({ children }: { children?: ReactNode }) => children ?? null, {
  Screen: () => null,
});
