// TG-355: expo-location behind the pure PositionReader of lib/freshPickup.
import * as Location from 'expo-location';
import type { Fix, PositionReader } from '@/lib/freshPickup';

// The phone's time for the fix travels with it: its age is never reset (TG-355 R1).
const toFix = (pos: Location.LocationObject | null): Fix | null =>
  pos
    ? {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        timestamp: pos.timestamp,
      }
    : null;

async function granted(): Promise<boolean> {
  return (await Location.getForegroundPermissionsAsync()).status === 'granted';
}

export const expoPositionReader: PositionReader = {
  lastKnown: async (maxAgeMs) => {
    if (!(await granted())) return null;
    return toFix(await Location.getLastKnownPositionAsync(maxAgeMs ? { maxAge: maxAgeMs } : undefined));
  },
  current: async () => {
    if (!(await granted())) return null;
    return toFix(await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
  },
  // The try the home screen made before TG-355 when the fix was over 100 m off.
  precise: async () => {
    if (!(await granted())) return null;
    return toFix(await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }));
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};
