// ============================================================
// The last passenger vehicle a rider booked (TG-106), per account, on this
// phone. The booking selects it again when it has a price for the new trip.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { isDefaultableService, type DefaultableService } from '@/lib/defaultService';

export function lastServiceKey(userId: string): string {
  return `@tricigo/last_service:${userId}`;
}

/** Saves a passenger vehicle; a delivery or Moto Deportiva is not saved. Never throws. */
export async function rememberLastService(userId: string | null | undefined, slug: string): Promise<void> {
  if (!userId || !isDefaultableService(slug)) return;
  try {
    await AsyncStorage.setItem(lastServiceKey(userId), slug);
  } catch { /* best effort: the next booking falls back to the cheapest */ }
}

/** The saved vehicle, or null (none, unreadable, or not a vehicle the booking may choose). */
export async function readLastService(userId: string | null | undefined): Promise<DefaultableService | null> {
  if (!userId) return null;
  try {
    const v = await AsyncStorage.getItem(lastServiceKey(userId));
    return isDefaultableService(v) ? v : null;
  } catch {
    return null;
  }
}
