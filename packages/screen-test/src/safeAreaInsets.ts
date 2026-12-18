// Screen tests — the insets the safe-area stub reports (./stubs/safe-area-context.tsx).
//
// None unless a test sets them: `setSafeAreaInsets({ bottom: 34 })` gives the
// screen an iPhone's home indicator. The screen-test setup resets them before
// every test. Kept apart from the stub so a test can import it without pulling
// in react-native-web.

export interface EdgeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const NO_INSETS: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
let insets: EdgeInsets = { ...NO_INSETS };

/** Gives the screen the insets of a device. Missing edges are 0. */
export function setSafeAreaInsets(next: Partial<EdgeInsets>): void {
  insets = { ...NO_INSETS, ...next };
}

/** Back to no insets. The screen-test setup calls it before every test. */
export function resetSafeAreaInsets(): void {
  insets = { ...NO_INSETS };
}

export function currentSafeAreaInsets(): EdgeInsets {
  return insets;
}
