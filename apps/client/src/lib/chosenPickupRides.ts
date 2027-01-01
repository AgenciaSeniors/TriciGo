// The rides whose pickup the rider chose or confirmed (TG-355). The ride does not say it, and the booking
// that asked for it is gone, or is another one, when "Cambiar a Moto" makes a new booking of the ride. Any
// other ride has a pickup the app may have written minutes ago, and "Solicitar" asks about it: also when
// the phone cannot say. Kept on the phone: the app can be opened again while it searches.

import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = '@tricigo/chosen_pickup_rides';
/** Refused requests count too, and one of the first can still be searching. They are only ids. */
const KEPT = 50;
/** A storage that does not answer must not hold "Cambiar a Moto". */
const PATIENCE_MS = 2_000;

let noted: string[] = [];

async function stored(): Promise<string[]> {
  try {
    const ids: unknown = JSON.parse(await AsyncStorage.getItem(KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function noteChosenPickupRide(rideId: string): void {
  noted = [rideId, ...noted.filter((id) => id !== rideId)].slice(0, KEPT);
  void (async () => {
    const ids = [...new Set([...noted, ...await stored()])].slice(0, KEPT);
    await AsyncStorage.setItem(KEY, JSON.stringify(ids));
  })().catch(() => { /* Known until the app is closed. */ });
}

/** Whether it is known that the rider chose it. "No" is also "nobody knows". */
export async function hadChosenPickup(rideId: string): Promise<boolean> {
  if (noted.includes(rideId)) return true;
  const late = new Promise<string[]>((resolve) => { setTimeout(() => resolve([]), PATIENCE_MS); });
  return (await Promise.race([stored(), late])).includes(rideId);
}
