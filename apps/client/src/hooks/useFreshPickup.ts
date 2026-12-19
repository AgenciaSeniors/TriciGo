import { useCallback, useRef } from 'react';
import { Alert } from 'react-native';
import i18next from 'i18next';
import * as Location from 'expo-location';
import { useTranslation } from 'react-i18next';
import { formatDistance, reverseGeocode } from '@tricigo/utils';
import { useRideStore } from '@/stores/ride.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import {
  farAutomaticPickupMeters,
  getLatestFix,
  refreshAutomaticPickup,
  rememberLatestFix,
  type LatLng,
  type PositionReader,
  type RecentPosition,
} from '@/lib/freshPickup';

const toLatLng = (pos: Location.LocationObject | null): LatLng | null =>
  pos ? { latitude: pos.coords.latitude, longitude: pos.coords.longitude } : null;

/** expo-location behind the pure reader of lib/freshPickup. */
export const expoPositionReader: PositionReader = {
  lastKnown: async (maxAgeMs) => {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    return toLatLng(await Location.getLastKnownPositionAsync(maxAgeMs ? { maxAge: maxAgeMs } : undefined));
  },
  current: async () => {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    return toLatLng(await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * TG-355: on focus and on return to the app, read a recent position and move
 * the automatic pickup there (a pickup the rider chose stays). The home tab
 * stays mounted, so a once-on-mount read was frozen at app-open time.
 */
export function useFreshPickup(onPosition?: (pos: RecentPosition) => void): void {
  const { t } = useTranslation('rider');
  const running = useRef(false);
  const onPositionRef = useRef(onPosition);
  onPositionRef.current = onPosition;

  const refresh = useCallback(() => {
    if (running.current) return;
    running.current = true;
    const detectingText = t('home.detecting_address', { defaultValue: 'Detectando dirección...' });
    void refreshAutomaticPickup({
      reader: expoPositionReader,
      pickup: () => useRideStore.getState().draft.pickup,
      prefetched: () => useRideStore.getState().prefetchedPickup,
      detectingText,
      canUpdatePickup: () => {
        const s = useRideStore.getState();
        // Only while the rider is choosing a trip; setPickup also ignores a pinned live ride.
        return s.flowStep === 'idle' || s.flowStep === 'selecting' || s.flowStep === 'reviewing';
      },
      reverseGeocode: (loc) => reverseGeocode(loc.latitude, loc.longitude),
      onPosition: (pos) => {
        if (pos.fresh) rememberLatestFix(pos.location);
        onPositionRef.current?.(pos);
      },
      fill: (address, loc) => {
        const store = useRideStore.getState();
        store.setPrefetchedPickup({ address, location: loc });
        store.setPickup(address, loc);
      },
    }).catch(() => { /* never block booking */ }).finally(() => { running.current = false; });
  }, [t]);

  useRefreshOnFocus(refresh);
}

/**
 * TG-355: before requesting, ask if the automatic pickup is far from the
 * rider's latest fix. Without a fix (GPS slow or denied) it just requests.
 */
export function confirmIfPickupFar(proceed: () => void): void {
  const { draft, prefetchedPickup } = useRideStore.getState();
  const detectingText = i18next.t('rider:home.detecting_address', { defaultValue: 'Detectando dirección...' });
  const meters = farAutomaticPickupMeters(draft.pickup, prefetchedPickup, detectingText, getLatestFix());
  if (meters == null) {
    proceed();
    return;
  }
  Alert.alert(
    i18next.t('rider:home.pickup_far_title', { defaultValue: 'Tu recogida está lejos de ti' }),
    i18next.t('rider:home.pickup_far_body', {
      defaultValue: 'El punto de recogida está a {{distance}} de donde estás ahora. ¿Quieres pedir el viaje igual?',
      distance: formatDistance(meters),
    }),
    [
      { text: i18next.t('rider:home.pickup_far_cancel', { defaultValue: 'Revisar recogida' }), style: 'cancel' },
      { text: i18next.t('rider:home.pickup_far_confirm', { defaultValue: 'Pedir igual' }), onPress: proceed },
    ],
  );
}
