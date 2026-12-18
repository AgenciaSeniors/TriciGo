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
  setParams: vi.fn(),
  canGoBack: vi.fn(() => true),
};

export function useRouter() {
  return router;
}

export function useLocalSearchParams<T = Record<string, string>>(): T {
  return searchParams as T;
}

export const useGlobalSearchParams = useLocalSearchParams;

export function useSegments(): string[] {
  return [];
}

export function usePathname(): string {
  return '/';
}

// The focus callbacks of the screens on screen, for refocusScreens() and blurScreens(). The value
// is the cleanup the callback returned the last time it ran, or 'blurred' after blurScreens().
const focusEffects = new Map<() => void | (() => void), (() => void) | undefined | 'blurred'>();

// The screen is always focused in a test: run the callback like an effect.
export function useFocusEffect(effect: () => void | (() => void)): void {
  useEffect(() => {
    const cleanup = effect();
    focusEffects.set(effect, typeof cleanup === 'function' ? cleanup : undefined);
    return () => {
      const current = focusEffects.get(effect);
      focusEffects.delete(effect);
      if (typeof current === 'function') current();
    };
  }, [effect]);
}

/**
 * Runs the focus callbacks of the mounted screens again, as when the person comes back to a
 * screen from another one. Wrap it in act() (or follow it with flush()).
 */
export function refocusScreens(): void {
  for (const [effect, state] of [...focusEffects]) {
    const cleanup = effect();
    // After blurScreens() the screen is focused again: keep its new cleanup for the next blur.
    if (state === 'blurred') focusEffects.set(effect, typeof cleanup === 'function' ? cleanup : undefined);
  }
}

/**
 * Runs the focus cleanups of the mounted screens, as when the person moves to another tab and the
 * screen stays mounted. refocusScreens() focuses them again. Wrap it in act().
 */
export function blurScreens(): void {
  for (const [effect, state] of [...focusEffects]) {
    if (state === 'blurred') continue;
    focusEffects.set(effect, 'blurred');
    if (typeof state === 'function') state();
  }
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
