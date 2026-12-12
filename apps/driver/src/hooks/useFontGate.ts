import { useEffect, useRef, useState } from 'react';

/**
 * How long the app waits for its fonts before it opens anyway. Fonts ship with
 * the app (or with the OTA update), so they normally load in well under a
 * second; past this, text renders in the system font rather than leaving the
 * driver on the splash screen.
 */
export const FONT_LOAD_TIMEOUT_MS = 3000;

/** How the fonts settled after the gate had already opened without them. */
export type FontGateOutcome = 'loaded' | 'error';

/**
 * What the gate tells its caller. Each one is called at most once per mount,
 * and none of them can keep the app closed.
 */
export interface FontGateHandlers {
  /** A font failed to load, in time or late. */
  onError?: (error: Error) => void;
  /**
   * The wait ran out before the fonts loaded or failed, so the app opened with
   * the system font. Not called when they loaded or failed in time.
   * `elapsedMs`: since the gate first rendered, which is when useFonts starts
   * loading; more than the timeout when the JavaScript thread was busy.
   */
  onTimeout?: (elapsedMs: number) => void;
  /**
   * After onTimeout, the fonts finally loaded or one failed. `elapsedMs` is
   * measured the same way, when the gate sees the new state (a few ms after
   * expo-font resolves, the time of one render).
   */
  onLateSettle?: (outcome: FontGateOutcome, elapsedMs: number) => void;
}

/** Monotonic where the runtime has it (Hermes, jsdom), so a clock change cannot bend the measure. */
function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Whether the app can render, given the state `useFonts` reports.
 *
 * `useFonts` only turns `loaded` true when every font loaded: if one fails,
 * it reports the error and `loaded` stays false for good, and a root layout
 * that waits for `loaded` never leaves the splash screen. Here a failed or a
 * slow font opens the app with the system font instead. The handlers say
 * which of the two happened (see FontGateHandlers); the gate itself reports
 * nothing anywhere.
 */
export function useFontGate(
  loaded: boolean,
  error: Error | null,
  handlers: FontGateHandlers = {},
  timeoutMs: number = FONT_LOAD_TIMEOUT_MS,
): boolean {
  const settled = loaded || error != null;
  const [timedOut, setTimedOut] = useState(false);
  const [startedAt] = useState(nowMs);

  // The latest handlers, so an inline object does not restart the timer.
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  const timeoutCalled = useRef(false);
  useEffect(() => {
    if (settled) return;
    const timer = setTimeout(() => {
      setTimedOut(true);
      if (timeoutCalled.current) return;
      timeoutCalled.current = true;
      latest.current.onTimeout?.(nowMs() - startedAt);
    }, timeoutMs);
    return () => clearTimeout(timer);
  }, [settled, timeoutMs, startedAt]);

  const lateCalled = useRef(false);
  useEffect(() => {
    if (!timedOut || !settled || lateCalled.current) return;
    lateCalled.current = true;
    latest.current.onLateSettle?.(loaded ? 'loaded' : 'error', nowMs() - startedAt);
  }, [timedOut, settled, loaded, startedAt]);

  const reported = useRef<Error | null>(null);
  useEffect(() => {
    if (!error || reported.current === error) return;
    reported.current = error;
    latest.current.onError?.(error);
  }, [error]);

  return settled || timedOut;
}
