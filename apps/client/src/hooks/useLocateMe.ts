import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import * as Location from 'expo-location';
import Toast from 'react-native-toast-message';
import { useTranslation } from '@tricigo/i18n';
import { getFreshPosition } from '@/lib/userLocation';

/**
 * "Center on my location" behavior behind a map FAB.
 *
 * Requests permission (explaining the denial rather than failing silently),
 * resolves a position, and hands it to `onFix` as [lng, lat] — Mapbox order,
 * ready for setCamera. Everything else is left to the caller: the picker
 * moves its pin, the vehicle-selection map just flies the camera.
 *
 * A position that does not come is said: the map stays where it was, and without a word it looked as
 * if that was where the rider is (TG-355). So is one that can be a long way off.
 *
 * `moves` counts what the rider did to the map: a position that comes after they
 * moved it themselves does not take it away from there (TG-8).
 */
export function useLocateMe(onFix: (lng: number, lat: number) => void, moves?: () => number) {
  const { t } = useTranslation('rider');
  const [isLocating, setIsLocating] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const locate = useCallback(async () => {
    if (isLocating) return;
    const sayNoPosition = () => Toast.show({ type: 'info', text1: t('ride.location_error') });
    setIsLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(t('ride.location_off_title'), t('ride.location_off_body'));
        return;
      }
      const before = moves?.();
      const pos = await getFreshPosition();
      if (!mountedRef.current || moves?.() !== before) return;
      if (!pos) { sayNoPosition(); return; }
      onFix(pos.longitude, pos.latitude);
      if (pos.approximate) Toast.show({ type: 'info', text1: t('ride.location_approximate') });
    } catch {
      if (mountedRef.current) sayNoPosition();
    } finally {
      if (mountedRef.current) setIsLocating(false);
    }
  }, [isLocating, onFix, moves, t]);

  return { locate, isLocating };
}
