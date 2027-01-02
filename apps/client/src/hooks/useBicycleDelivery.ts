import { useCallback } from 'react';
import { create } from 'zustand';
import { deliveryService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from './useRefreshOnFocus';

interface BicycleDeliveryState {
  /** Whose answer it is: a test account can order before everyone else. */
  userId: string | null;
  available: boolean;
}

// The delivery form reads it, and useRideActions when it builds its list of prices.
export const useBicycleDeliveryStore = create<BicycleDeliveryState>(() => ({ userId: null, available: false }));

/** Whether the signed-in account can send a package by bicycle, or null while it is not known. */
function answerFor(state: BicycleDeliveryState, userId: string | undefined): boolean | null {
  return userId && state.userId === userId ? state.available : null;
}

/** Non-hook read for callbacks (estimates). */
export function isBicycleDeliveryAvailable(): boolean {
  return answerFor(useBicycleDeliveryStore.getState(), useAuthStore.getState().user?.id) === true;
}

/** TG-4: bicycles open first to test accounts, then to everyone (platform_config.bicicleta_public). */
export function useBicycleDelivery(): boolean | null {
  const userId = useAuthStore((s) => s.user?.id);
  const refresh = useCallback(() => {
    if (!userId) return;
    deliveryService
      .canOrderBicycle(userId)
      .then((available) => useBicycleDeliveryStore.setState({ userId, available }))
      .catch(() => { /* offline: keep the last answer, ask again on focus */ });
  }, [userId]);
  useRefreshOnFocus(refresh);
  return useBicycleDeliveryStore((s) => answerFor(s, userId));
}
