import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** The phone's "reduce motion" setting, followed while the screen is open. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let mounted = true;
    // The question can fail on a phone without the service: then nothing is reduced.
    AccessibilityInfo.isReduceMotionEnabled?.()
      ?.then((on) => { if (mounted) setReduced(!!on); })
      ?.catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (on) => { if (mounted) setReduced(on); });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  return reduced;
}
