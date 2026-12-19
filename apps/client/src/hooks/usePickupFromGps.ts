import { useEffect } from 'react';
import * as Location from 'expo-location';
import { useTranslation } from 'react-i18next';
import { reverseGeocode } from '@tricigo/utils';
import { useRideStore } from '@/stores/ride.store';
import { startPickupFromGps, type LatLng } from '@/lib/pickupFromGps';
import {
  FRESH_FIX_TIMEOUT_MS,
  RECENT_POSITION_MAX_AGE_MS,
  beginPositionRead,
  canWriteAutoPickup,
  claimAutoPickupWrite,
  getLatestFix,
} from '@/lib/freshPickup';
import { followLatestFix, recordFix, writeAutoPickup } from '@/lib/autoPickup';

const toLatLng = (pos: Location.LocationObject): LatLng => ({
  latitude: pos.coords.latitude,
  longitude: pos.coords.longitude,
});

/**
 * Fills the service picker's pickup from the rider's position when the home
 * screen could not (see `startPickupFromGps`). Starts once per mount of the
 * picker: a pickup the rider clears afterwards is theirs to fill.
 */
export function usePickupFromGps(): void {
  const { t } = useTranslation('rider');

  useEffect(() => {
    // What the home screen shows while it looks the address up (same call).
    const detecting = t('home.detecting_address', { defaultValue: 'Detectando dirección...' });
    const pickup = () => useRideStore.getState().draft.pickup;
    // TG-355: one read number for this mount; a later read (focus, return to
    // the app, the home screen) that writes first wins over this one.
    const readId = beginPositionRead();

    return startPickupFromGps({
      pickupIsPending: () => {
        const current = pickup();
        // No later read wrote the pickup (its own point is checked when it writes).
        if (!canWriteAutoPickup(readId, getLatestFix())) return false;
        return !current || (current.auto === true && current.address === detecting);
      },
      pendingLocation: () => {
        const current = pickup();
        return current && current.address === detecting ? current.location : null;
      },
      hasPermission: async () => (await Location.getForegroundPermissionsAsync()).status === 'granted',
      // TG-355: only a recent fix; an old one waits FRESH_FIX_TIMEOUT_MS for the GPS.
      lastKnown: async () => {
        const pos = await Location.getLastKnownPositionAsync({ maxAge: RECENT_POSITION_MAX_AGE_MS });
        return pos ? toLatLng(pos) : null;
      },
      staleFallback: async () => {
        const pos = await Location.getLastKnownPositionAsync();
        return pos ? toLatLng(pos) : null;
      },
      staleAfterMs: FRESH_FIX_TIMEOUT_MS,
      watchFirstFix: (onFix) => {
        let subscription: Location.LocationSubscription | null = null;
        let stopped = false;
        Location.watchPositionAsync(
          // No "turn on location" dialog: the rider did not ask for this.
          { accuracy: Location.Accuracy.Balanced, mayShowUserSettingsDialog: false },
          (pos) => {
            const loc = toLatLng(pos);
            recordFix(readId, { location: loc, accuracy: pos.coords.accuracy, fresh: true, at: pos.timestamp });
            onFix(loc);
          },
        )
          .then((sub) => {
            if (stopped) sub.remove();
            else subscription = sub;
          })
          .catch(() => {
            // Location off: the rider types the pickup.
          });
        return () => {
          stopped = true;
          subscription?.remove();
        };
      },
      reverseGeocode: (loc) => reverseGeocode(loc.latitude, loc.longitude),
      fill: (address, loc) => { writeAutoPickup(readId, address, loc); },
      // Only the text changes: the rider's notes stay, and the trip is the same.
      setAddress: (address) => {
        const store = useRideStore.getState();
        const current = store.draft.pickup;
        if (!current?.auto) return;
        if (!claimAutoPickupWrite(readId, current.location)) {
          void followLatestFix();
          return;
        }
        store.setPrefetchedPickup({ address, location: current.location });
        store.setEndpointAddress('pickup', address);
      },
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
  }, [t]);
}
