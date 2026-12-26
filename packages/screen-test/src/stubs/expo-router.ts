// Screen tests — stand-in for expo-router. Navigation is recorded on `router`
// (vi.fn), and the route params a screen reads come from setSearchParams().
import { useEffect, useRef, type ReactNode } from 'react';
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

// The focus subscriptions of the screens on screen, for refocusScreens() and blurScreens(): one
// per useFocusEffect call, kept across a change of its callback. `cleanup` is what the callback
// returned the last time it ran while focused. TG-110 m2 R2: the blur belongs to the subscription,
// not to the callback, so a callback replaced while blurred waits for the refocus.
interface FocusSubscription {
  effect: () => void | (() => void);
  cleanup: (() => void) | undefined;
  blurred: boolean;
}
const focusSubscriptions = new Set<FocusSubscription>();

function runFocus(sub: FocusSubscription): void {
  const cleanup = sub.effect();
  sub.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
}

// The screen is focused unless blurScreens() said otherwise: run the callback like an effect.
export function useFocusEffect(effect: () => void | (() => void)): void {
  const ref = useRef<FocusSubscription | null>(null);
  if (!ref.current) ref.current = { effect, cleanup: undefined, blurred: false };
  useEffect(() => {
    const sub = ref.current!;
    sub.effect = effect;
    focusSubscriptions.add(sub);
    // Blurred: the new callback runs on the refocus, as in expo-router.
    if (!sub.blurred) runFocus(sub);
    return () => {
      // A new callback or the unmount: the running one stops (it already did if blurred).
      const cleanup = sub.cleanup;
      sub.cleanup = undefined;
      focusSubscriptions.delete(sub);
      if (cleanup) cleanup();
    };
  }, [effect]);
}

/**
 * Runs the focus callbacks of the mounted screens again, as when the person comes back to a
 * screen from another one. Wrap it in act() (or follow it with flush()).
 */
export function refocusScreens(): void {
  for (const sub of [...focusSubscriptions]) {
    if (sub.blurred) {
      // Focused again: the current callback runs once, and its cleanup is kept for the next blur.
      sub.blurred = false;
      runFocus(sub);
    } else {
      sub.effect();
    }
  }
}

/**
 * Runs the focus cleanups of the mounted screens, as when the person moves to another tab and the
 * screen stays mounted. refocusScreens() focuses them again. Wrap it in act().
 */
export function blurScreens(): void {
  for (const sub of [...focusSubscriptions]) {
    if (sub.blurred) continue;
    sub.blurred = true;
    const cleanup = sub.cleanup;
    sub.cleanup = undefined;
    if (cleanup) cleanup();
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
