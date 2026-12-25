import { useCallback, useEffect, useRef, useState } from 'react';
import { OPENING_CAP_MS, OPENING_SETTLE_MS } from './openingTimeline';

/**
 * Whether the opening is still on screen: until its movement is over and the
 * app has something to show, and never past the cap.
 *
 * The end of the movement is told by the movement itself. It used to be a timer
 * of the same length, but the movement starts when the interface thread draws
 * its first frame, and with the first screen mounting under it that is later:
 * the opening left before its last part.
 *
 * @param started the opening is being drawn (the fonts are loaded)
 * @param ready the app knows enough to choose its first screen
 * @returns onMoved: for OpeningSplash, to call when the movement is over
 */
export function useOpeningVisible(started: boolean, ready: boolean): [visible: boolean, onMoved: () => void] {
  const [moved, setMoved] = useState(false);
  const [capPassed, setCapPassed] = useState(false);
  const [settled, setSettled] = useState(false);
  const onMoved = useCallback(() => setMoved(true), []);

  useEffect(() => {
    if (!started) return;
    const cap = setTimeout(() => setCapPassed(true), OPENING_CAP_MS);
    return () => clearTimeout(cap);
  }, [started]);

  useEffect(() => {
    if (!ready) return;
    const settle = setTimeout(() => setSettled(true), OPENING_SETTLE_MS);
    return () => clearTimeout(settle);
  }, [ready]);

  // Once gone it does not come back, even if the app is loading again (a logout).
  const gone = useRef(false);
  if (capPassed || (moved && ready && settled)) gone.current = true;
  return [!gone.current, onMoved];
}
