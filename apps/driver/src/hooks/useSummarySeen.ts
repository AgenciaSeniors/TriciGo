import { useCallback } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { forgetOpenTrip } from '@/services/openTrip';

/**
 * The driver has the summary of this trip in front of him: its screen focused and the app in the
 * foreground. Only then is he told how it ended (TG-76). The home tab stays mounted under another tab, and
 * the trip poll also finds out in the background: a summary rendered there has not been seen by anyone, and
 * it has to come back if the app is closed before he returns.
 */
export function useSummarySeen(driverId: string | undefined, rideId: string | null): void {
  useFocusEffect(
    useCallback(() => {
      if (!driverId || !rideId) return;
      const seen = (state: string) => {
        if (state === 'active') void forgetOpenTrip(driverId, rideId);
      };
      seen(AppState.currentState);
      const sub = AppState.addEventListener('change', seen);
      return () => sub.remove();
    }, [driverId, rideId]),
  );
}
