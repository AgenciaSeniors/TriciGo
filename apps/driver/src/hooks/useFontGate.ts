import { useEffect, useRef, useState } from 'react';

/**
 * How long the app waits for its fonts before it opens anyway. Fonts ship with
 * the app (or with the OTA update), so they normally load in well under a
 * second; past this, text renders in the system font rather than leaving the
 * driver on the splash screen.
 */
export const FONT_LOAD_TIMEOUT_MS = 3000;

/**
 * Whether the app can render, given the state `useFonts` reports.
 *
 * `useFonts` only turns `loaded` true when every font loaded: if one fails,
 * it reports the error and `loaded` stays false for good, and a root layout
 * that waits for `loaded` never leaves the splash screen. Here a failed or a
 * slow font opens the app with the system font instead. The error goes to
 * `onError` once.
 */
export function useFontGate(
  loaded: boolean,
  error: Error | null,
  onError?: (error: Error) => void,
  timeoutMs: number = FONT_LOAD_TIMEOUT_MS,
): boolean {
  const settled = loaded || error != null;
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (settled) return;
    const timer = setTimeout(() => setTimedOut(true), timeoutMs);
    return () => clearTimeout(timer);
  }, [settled, timeoutMs]);

  const reported = useRef<Error | null>(null);
  useEffect(() => {
    if (!error || reported.current === error) return;
    reported.current = error;
    onError?.(error);
  }, [error, onError]);

  return settled || timedOut;
}
