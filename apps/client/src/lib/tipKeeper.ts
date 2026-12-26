// What this device keeps of the tips it sent (giveTip.ts in @tricigo/api, TG-18).
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { browserTipKeeper, processLock, type TipKeeper } from '@tricigo/api';
import { useRideStore } from '@/stores/ride.store';

const key = (rideId: string) => `@tricigo/tip_sent:${rideId}`;
const locks = processLock();

/** A read of the ride can bring its tip while another one is on its way. */
function rideHasTip(rideId: string): boolean {
  const { activeRide, pendingReviewsById } = useRideStore.getState();
  const has = (ride: { tip_amount?: number | null } | null | undefined) => (ride?.tip_amount ?? 0) > 0;
  return (activeRide?.id === rideId && has(activeRide)) || has(pendingReviewsById[rideId]);
}

/** One process, so the screens of the app share a lock, also the one that opens while a tip is on its way. */
const phoneTipKeeper: TipKeeper = {
  async read(rideId) {
    if (rideHasTip(rideId)) return 'done';
    try {
      return (await AsyncStorage.getItem(key(rideId))) === null ? null : 'sent';
    } catch {
      return 'unreadable';
    }
  },
  async rememberSent(rideId) {
    try {
      await AsyncStorage.setItem(key(rideId), 'sent');
      return true;
    } catch {
      return false;
    }
  },
  // The ride has it from now on, and it is read before another one goes out.
  rememberDone: (rideId) => phoneTipKeeper.forget(rideId),
  async forget(rideId) {
    await AsyncStorage.removeItem(key(rideId)).catch(() => undefined);
  },
  async inTurn(rideId, send) {
    await locks.run(key(rideId), () => send(() => 'mine'));
    return true;
  },
};

/** The web version of the app shares its storage and its turns between tabs, as tricigo.com. */
export const tipKeeper = (): TipKeeper => (Platform.OS === 'web' ? browserTipKeeper : phoneTipKeeper);
