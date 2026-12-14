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
 * Whether the OS delivers notifications to this phone, for the switch in
 * Settings. Same hook as the driver's (apps/driver/src/hooks/useNotificationsBlocked.ts).
 *
 * Re-checks when the app returns to the foreground, so coming back from system
 * Settings is enough. If the permission cannot be read, it says nothing (not blocked).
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
