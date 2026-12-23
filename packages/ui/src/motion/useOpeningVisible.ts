import { useEffect, useRef, useState } from 'react';
import { getMotionLevel } from './motionStore';
import { OPENING_CAP_MS, OPENING_MS, OPENING_SETTLE_MS } from './openingTimeline';

/**
 * Whether the opening is still on screen: until the app has something to show,
 * at least what the movement needs, and never past the cap. It used to be a
 * fixed 2.5 s after the fonts, ready or not.
 *
 * @param started the opening is being drawn (the fonts are loaded)
 * @param ready the app knows enough to choose its first screen
 */
export function useOpeningVisible(started: boolean, ready: boolean): boolean {
  const [movementDone, setMovementDone] = useState(false);
  const [capPassed, setCapPassed] = useState(false);
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (!started) return;
    const movement = setTimeout(() => setMovementDone(true), OPENING_MS[getMotionLevel()]);
    const cap = setTimeout(() => setCapPassed(true), OPENING_CAP_MS);
    return () => {
      clearTimeout(movement);
      clearTimeout(cap);
    };
  }, [started]);

  useEffect(() => {
    if (!ready) return;
    const settle = setTimeout(() => setSettled(true), OPENING_SETTLE_MS);
    return () => clearTimeout(settle);
  }, [ready]);

  // Once gone it does not come back, even if the app is loading again (a logout).
  const gone = useRef(false);
  if (capPassed || (movementDone && ready && settled)) gone.current = true;
  return !gone.current;
}
