import { useCallback, useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import i18next from 'i18next';
import { useTranslation } from 'react-i18next';
import { formatDistance, isPlaceholderAddress, reverseGeocode } from '@tricigo/utils';
import { confirmedBookingIdentity, useRideStore } from '@/stores/ride.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import {
  REQUEST_POSITION_MAX_AGE_MS,
  beginPositionRead,
  canWriteAutoPickup,
  farAutomaticPickupMeters,
  getLatestFix,
  readRecentPosition,
  refreshAutomaticPickup,
  type RecentPosition,
} from '@/lib/freshPickup';
import { expoPositionReader } from '@/lib/positionReader';
import { canUpdateAutoPickup, followLatestFix, holdAutoFollow, recordFix, writeAutoPickup } from '@/lib/autoPickup';

export { expoPositionReader };

/**
 * TG-355: on focus and on return to the app, read a recent position and move
 * the automatic pickup there (a pickup the rider chose stays). The home tab
 * stays mounted, so a once-on-mount read was frozen at app-open time.
 *
 * Every event starts its own read (no "already running" guard): a newer read
 * never waits for an older one, and an older one that answers late writes
 * nothing (lib/freshPickup owner). `onPosition` is called only while mounted.
 */
export function useFreshPickup(onPosition?: (pos: RecentPosition) => void): void {
  const { t } = useTranslation('rider');
  const mounted = useRef(true);
  const onPositionRef = useRef(onPosition);
  onPositionRef.current = onPosition;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refresh = useCallback(() => {
    const readId = beginPositionRead();
    const detectingText = t('home.detecting_address', { defaultValue: 'Detectando dirección...' });
    void refreshAutomaticPickup({
      reader: expoPositionReader,
      pickup: () => useRideStore.getState().draft.pickup,
      detectingText,
      canUpdatePickup: canUpdateAutoPickup,
      reverseGeocode: (loc) => reverseGeocode(loc.latitude, loc.longitude),
      onPosition: (pos) => {
        if (!recordFix(readId, pos)) return false;
        if (mounted.current) onPositionRef.current?.(pos);
        return true;
      },
      fill: (address, loc) => writeAutoPickup(readId, address, loc),
      stillLatest: (point) => canWriteAutoPickup(readId, point),
    }).then((outcome) => {
      // A newer fix superseded this read's point: the pickup follows that fix.
      if (outcome === 'superseded') void followLatestFix();
    }).catch(() => { /* never block booking */ });
  }, [t]);

  useRefreshOnFocus(refresh);
}

let checkingPickup = false;

/** The pickup or price changed after the tap: nothing is sent, the rider looks again. */
export function showPickupChanged(): void {
  Alert.alert(
    i18next.t('rider:home.pickup_changed_title', { defaultValue: 'La recogida cambió' }),
    i18next.t('rider:home.pickup_changed_body', {
      defaultValue: 'Actualizamos el punto de recogida mientras decidías. Revísalo y vuelve a pedir el viaje.',
    }),
  );
}

/**
 * TG-355: before requesting, read where the rider is now (a fix no older than
 * REQUEST_POSITION_MAX_AGE_MS, else a new one within the GPS timeout) and ask
 * if the automatic pickup is far from it. Without a position (GPS slow or
 * denied) it just requests. It requests only the pickup and price shown at
 * the tap (discounts included): if either changed while the GPS was read or while the question was
 * open, nothing is sent and the rider sees the new pickup.
 */
export async function confirmIfPickupFar(proceed: () => void): Promise<void> {
  if (checkingPickup) return;
  checkingPickup = true;
  // A placeholder label that resolves on the same point is not a change.
  const tapped = useRideStore.getState().draft.pickup;
  const withAddress = !tapped || !isPlaceholderAddress(tapped.address);
  // The pickup, trip and price as shown, discounts included (shared with useRide).
  const identity = (s: ReturnType<typeof useRideStore.getState>) => confirmedBookingIdentity(s, { withAddress });
  // What the rider saw when they tapped, taken before any wait: the request
  // goes on only for this pickup and price, with or without the question.
  const tappedIdentity = identity(useRideStore.getState());
  let rider = null as RecentPosition['location'] | null;
  // A map position that lands during the check moves the automatic pickup
  // only after it (lib/autoPickup): the check compares what was tapped.
  const releaseFollow = holdAutoFollow();
  try {
    const readId = beginPositionRead();
    const pos = await readRecentPosition(expoPositionReader, REQUEST_POSITION_MAX_AGE_MS).catch(() => null);
    // This read checks the pickup, it never writes one. Its answer counts only
    // if the owner takes it: a newer read may already have given a position.
    if (pos?.fresh) recordFix(readId, pos, { writesPickup: false });
    // Where the rider is: the owner's latest position (this read's when it won;
    // with the GPS slow or denied, one another screen read moments ago).
    rider = getLatestFix(REQUEST_POSITION_MAX_AGE_MS);
  } finally {
    checkingPickup = false;
  }

  const changed = identity(useRideStore.getState()) !== tappedIdentity;
  releaseFollow();
  if (changed) {
    showPickupChanged();
    return;
  }
  const shown = useRideStore.getState();
  const detectingText = i18next.t('rider:home.detecting_address', { defaultValue: 'Detectando dirección...' });
  const meters = farAutomaticPickupMeters(shown.draft.pickup, detectingText, rider);
  if (meters == null) {
    proceed();
    return;
  }
  const shownIdentity = tappedIdentity;
  const shownAddress = shown.draft.pickup?.address ?? '';
  Alert.alert(
    i18next.t('rider:home.pickup_far_title', { defaultValue: 'Tu recogida está lejos de ti' }),
    i18next.t('rider:home.pickup_far_body', {
      defaultValue: 'El punto de recogida, {{address}}, está a {{distance}} de donde estás ahora. ¿Quieres pedir el viaje igual?',
      address: shownAddress,
      distance: formatDistance(meters),
    }),
    [
      { text: i18next.t('rider:home.pickup_far_cancel', { defaultValue: 'Revisar recogida' }), style: 'cancel' },
      {
        text: i18next.t('rider:home.pickup_far_confirm', { defaultValue: 'Pedir igual' }),
        onPress: () => {
          if (identity(useRideStore.getState()) !== shownIdentity) {
            showPickupChanged();
            return;
          }
          // The rider accepted this pickup: nothing automatic moves it now.
          useRideStore.getState().markPickupManual();
          proceed();
        },
      },
    ],
  );
}
