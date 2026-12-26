// The rides whose pickup the app wrote from a GPS reading (TG-355). The ride does not say it, and the
// booking that asked for it is gone, or is another one, when "Cambiar a Moto" makes a new booking of the
// ride. Kept on the phone: the app can be opened again while it searches.

import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = '@tricigo/automatic_pickup_rides';
/** A rider has two rides at a time at most. */
const KEPT = 6;

let noted: string[] = [];

async function stored(): Promise<string[]> {
  try {
    const ids: unknown = JSON.parse(await AsyncStorage.getItem(KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function noteAutomaticPickupRide(rideId: string): void {
  noted = [rideId, ...noted.filter((id) => id !== rideId)].slice(0, KEPT);
  void (async () => {
    const ids = [...new Set([...noted, ...await stored()])].slice(0, KEPT);
    await AsyncStorage.setItem(KEY, JSON.stringify(ids));
  })().catch(() => { /* Known until the app is closed. */ });
}

export async function hadAutomaticPickup(rideId: string): Promise<boolean> {
  if (noted.includes(rideId)) return true;
  // A storage that does not answer must not hold "Cambiar a Moto".
  const late = new Promise<string[]>((resolve) => { setTimeout(() => resolve([]), 2_000); });
  return (await Promise.race([stored(), late])).includes(rideId);
}
