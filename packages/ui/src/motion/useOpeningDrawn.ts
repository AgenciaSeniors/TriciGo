import { useCallback, useEffect, useRef, useState } from 'react';

/** The native splash waits this long for the pin of the opening, no more. */
export const OPENING_DRAW_CAP_MS = 400;

/**
 * Hides the native splash when the pin of the opening is on screen. Hiding it as
 * soon as the layer mounted left it without a pin while the image was decoded.
 *
 * It lives in the root layout, outside the error boundary: if the app breaks
 * before it draws the opening, the native splash still goes away and lets the
 * error screen be seen.
 *
 * @param mounted the opening is mounted (the fonts are loaded)
 * @param hideNativeSplash called once
 */
export function useOpeningDrawn(mounted: boolean, hideNativeSplash: () => void): [drawn: boolean, onPinLoad: () => void] {
  const [drawn, setDrawn] = useState(false);
  const done = useRef(false);
  const hide = useRef(hideNativeSplash);
  hide.current = hideNativeSplash;

  const onPinLoad = useCallback(() => {
    if (done.current) return;
    done.current = true;
    setDrawn(true);
    hide.current();
  }, []);

  useEffect(() => {
    if (!mounted) return;
    const cap = setTimeout(onPinLoad, OPENING_DRAW_CAP_MS);
    return () => clearTimeout(cap);
  }, [mounted, onPinLoad]);

  return [drawn, onPinLoad];
}
