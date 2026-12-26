import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * The phone's "reduce motion" setting, followed while the screen is open.
 * `unknown` is what it says until the phone answers: `true` for something that starts moving at once.
 */
export function useReducedMotion(unknown = false): boolean {
  const [reduced, setReduced] = useState(unknown);

  useEffect(() => {
    let mounted = true;
    // The setting can change before the first answer arrives: the change is the newer of the two.
    let changed = false;
    const answer = (on: boolean) => { if (mounted && !changed) setReduced(on); };
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (on: boolean) => {
      changed = true;
      if (mounted) setReduced(on);
    });
    // The question can fail on a phone without the service: then nothing is reduced.
    const asked = AccessibilityInfo.isReduceMotionEnabled?.();
    if (asked) asked.then((on) => answer(!!on)).catch(() => answer(false));
    else answer(false);
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  return reduced;
}
