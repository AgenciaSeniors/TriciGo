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
    const answer = (on: boolean) => { if (mounted) setReduced(on); };
    // The question can fail on a phone without the service: then nothing is reduced.
    const asked = AccessibilityInfo.isReduceMotionEnabled?.();
    if (asked) asked.then((on) => answer(!!on)).catch(() => answer(false));
    else answer(false);
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', answer);
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  return reduced;
}
