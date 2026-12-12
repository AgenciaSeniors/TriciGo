import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { classifyPushPermission } from '@tricigo/utils';

export interface NotificationPermission {
  /** The OS will not deliver notifications to this device. */
  blocked: boolean;
  /** While blocked: the OS can still show its own question. If not, only system Settings helps. */
  canAsk: boolean;
  /** Read it again now, for a screen that has just asked. */
  recheck: () => Promise<void>;
}

const ALLOWED = { blocked: false, canAsk: false };

/**
 * Whether the OS delivers notifications to this device.
 *
 * Why this exists: a driver whose notification permission is denied gets NO
 * ride-offer push at all. Measured 2026-08-02: 39 of the 60 drivers active in
 * the last 7 days had no push token registered — the documented fallout of the
 * permission dialog firing seconds after login, before the driver had any
 * context (fixed for new installs in #897, but a denial on Android 13+ is
 * permanent). Nothing on the home screen told them; they just sat online
 * waiting for rides that could never announce themselves.
 *
 * Re-checks whenever the app returns to the foreground, so what it powers (the
 * home banner, the switch in Settings) is right the moment the driver comes
 * back from system Settings — no reload, no restart.
 *
 * Fails CLOSED (not blocked) if the permission cannot be read: a spurious
 * "your notifications are off" on a driver who is actually fine would be worse
 * than staying quiet.
 */
export function useNotificationPermission(): NotificationPermission {
  const [permission, setPermission] = useState(ALLOWED);
  const cancelledRef = useRef(false);

  const check = useCallback(async () => {
    try {
      const current = await Notifications.getPermissionsAsync();
      if (cancelledRef.current) return;
      setPermission(
        current.granted ? ALLOWED : { blocked: true, canAsk: classifyPushPermission(current) !== 'blocked' },
      );
    } catch {
      if (!cancelledRef.current) setPermission(ALLOWED);
    }
  }, []);

  useEffect(() => {
    cancelledRef.current = false;
    check();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });

    return () => {
      cancelledRef.current = true;
      sub.remove();
    };
  }, [check]);

  return { ...permission, recheck: check };
}

/** Only whether the OS blocks them. */
export function useNotificationsBlocked(): boolean {
  return useNotificationPermission().blocked;
}
