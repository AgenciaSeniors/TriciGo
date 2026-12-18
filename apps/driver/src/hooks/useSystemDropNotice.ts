import { useEffect, useReducer } from 'react';
import { AppState } from 'react-native';
import { serverNowMs } from '@tricigo/api';
import { SYSTEM_DROP_NOTICE_MAX_AGE_MS, systemDropNotice } from '@/lib/systemDropNotice';

/**
 * systemDropNotice for a screen that stays mounted: the notice also leaves when its time is up.
 *
 * The rule reads the clock, but the home screen ran it only when something else made it render,
 * so "Te desconectamos a las 16:50" could stay for hours past its limit (TG-96). A timer renders
 * once it expires, and coming back to the app reads the clock again: timers do not run while the
 * phone has the app in the background.
 */
export function useSystemDropNotice(
  profile: Parameters<typeof systemDropNotice>[0],
  isOnlineInApp: boolean,
  dismissedDropAt: string | null,
): { dropAt: string } | null {
  const [checks, checkAgain] = useReducer((n: number) => n + 1, 0);
  const notice = systemDropNotice(profile, isOnlineInApp, serverNowMs(), dismissedDropAt);
  const dropAt = notice?.dropAt ?? null;

  // `checks` re-arms it: the server clock may have been corrected since, and the notice stays.
  useEffect(() => {
    if (!dropAt) return;
    const left = Date.parse(dropAt) + SYSTEM_DROP_NOTICE_MAX_AGE_MS - serverNowMs();
    const timer = setTimeout(checkAgain, Math.max(left, 0) + 1000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkAgain();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [dropAt, checks]);

  return notice;
}
