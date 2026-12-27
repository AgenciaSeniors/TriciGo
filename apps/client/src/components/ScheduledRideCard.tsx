import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { Card } from '@tricigo/ui/Card';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { serverNowMs } from '@tricigo/api';
import { rideService } from '@tricigo/api/services/ride';
import { scheduledRidePriceMessage, formatRideAmount, canCancelScheduledPriceRise, scheduledPriceIsHigher,
  formatScheduledAt, isScheduledRideLive, isWaitingForItsTime, logger, scheduledRideMayMove, trackEvent,
  SCHEDULED_DETAIL_REFRESH_MS,
} from '@tricigo/utils';
import type { Ride } from '@tricigo/types';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';

/**
 * On the detail of a ride booked for later (TG-86): its hour and the way to cancel it for free, until
 * its search opens. From then on it can have a driver, and canceling can cost stars: the home screen,
 * which shows the active ride, says so and cancels it. `onRefresh` reads the ride again.
 */
export function ScheduledRideCard({ ride, onRefresh }: { ride: Ride; onRefresh: () => void }) {
  const { t, i18n } = useTranslation('common');
  const price = scheduledRidePriceMessage(ride, (cup) => formatRideAmount(ride, cup));
  const [canceling, setCanceling] = useState(false);
  // The server found a driver on it: true even if the read that follows fails. A later read that
  // shows the ride waiting for its time again (the driver gave it back) clears it.
  const [taken, setTaken] = useState(false);
  const takenAt = useRef<Ride | null>(null);
  // The server cannot cancel it for free (no cancel_scheduled_ride yet): the button goes away.
  const [unavailable, setUnavailable] = useState(false);
  // TG-90 B2: whether the server can keep "it is free", asked before the button is shown. Until it
  // answers (undefined) or when the answer could not be read (null) there is no button and no promise.
  const [freeCancel, setFreeCancel] = useState<boolean | null | undefined>(undefined);
  const waiting = isWaitingForItsTime(ride);
  useEffect(() => {
    if (!waiting || freeCancel === true || freeCancel === false) return;
    let current = true;
    void rideService.canCancelScheduledForFree().then((can) => { if (current) setFreeCancel(can); });
    return () => { current = false; };
  }, [waiting, ride, freeCancel]);
  const live = isScheduledRideLive(ride);
  useEffect(() => {
    if (taken && waiting && takenAt.current && ride !== takenAt.current) {
      takenAt.current = null;
      setTaken(false);
    }
  }, [ride, taken, waiting]);

  // Not on mount: the detail has just read it.
  const mounted = useRef(false);
  useRefreshOnFocus(useCallback(() => {
    if (mounted.current && (waiting || live)) onRefresh();
    mounted.current = true;
  }, [waiting, live, onRefresh]));
  useEffect(() => {
    if (!waiting && !live) return;
    const timer = setInterval(() => {
      if (scheduledRideMayMove(ride, serverNowMs())) onRefresh();
    }, SCHEDULED_DETAIL_REFRESH_MS);
    return () => clearInterval(timer);
  }, [ride, waiting, live, onRefresh]);

  const cancel = async () => {
    setCanceling(true);
    try {
      await rideService.cancelScheduledRide(ride.id);
      trackEvent('ride_canceled', { ride_id: ride.id, reason: 'rider_canceled' });
      Toast.show({ type: 'success', text1: t('schedule.canceled', { defaultValue: 'Viaje cancelado' }) });
      onRefresh();
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'RIDE_CHANGED') {
        takenAt.current = ride;
        setTaken(true);
      }
      if (code === 'SCHEDULED_CANCEL_UNAVAILABLE') {
        setUnavailable(true);
        return;
      }
      // Closed already (support, or another phone): the detail says how it ended.
      if (code === 'RIDE_CHANGED' || code === 'RIDE_ALREADY_CLOSED') {
        onRefresh();
        return;
      }
      logger.warn('Could not cancel a scheduled ride', { rideId: ride.id, error: String(err) });
      Toast.show({
        type: 'error',
        text1: t('schedule.cancel_failed', { defaultValue: 'No pudimos cancelar el viaje. Revisa tu conexión e inténtalo de nuevo.' }),
      });
    } finally {
      setCanceling(false);
    }
  };

  const askToCancel = () => {
    const question = t('schedule.cancel_ask', { defaultValue: '¿Cancelar este viaje programado? Es gratis.' });
    // react-native-web's Alert.alert does nothing: the web build asks with the browser.
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function' && window.confirm(question)) void cancel();
      return;
    }
    Alert.alert(t('schedule.cancel', { defaultValue: 'Cancelar viaje' }), question, [
      { text: t('schedule.cancel_keep', { defaultValue: 'No, dejarlo' }), style: 'cancel' },
      { text: t('schedule.cancel', { defaultValue: 'Cancelar viaje' }), style: 'destructive', onPress: () => { void cancel(); } },
    ]);
  };

  if (live || (waiting && taken)) {
    const searching = live && ride.status === 'searching';
    return (
      <Card variant="outlined" padding="md" className="mb-4">
        <Text variant="bodySmall" className="mb-3">
          {searching
            ? t('schedule.live_searching', { defaultValue: 'Ya estamos buscando conductor para tu viaje.' })
            : taken
              ? t('schedule.cancel_refused', { defaultValue: 'No cancelamos nada: un conductor ya tomó tu viaje. Ábrelo para verlo o cancelarlo.' })
              : t('schedule.live_taken', { defaultValue: 'Un conductor ya tomó tu viaje.' })}
        </Text>
        {price && <Text variant="bodySmall" className="mb-3">{t(price.key, { ...price })}</Text>}
        {canCancelScheduledPriceRise(ride) && <Text variant="bodySmall" style={{ marginBottom: 12 }}>{t(scheduledPriceIsHigher(ride) ? 'schedule.free_price_cancel' : 'schedule.free_cancel')}</Text>}
        <Button title={t('schedule.open_live', { defaultValue: 'Ver viaje' })} fullWidth onPress={() => router.push('/(tabs)')} />
      </Card>
    );
  }
  if (!waiting || !ride.scheduled_at) return null;

  return (
    <Card variant="outlined" padding="md" className="mb-4">
      <Text variant="label">{t('schedule.done_title', { defaultValue: 'Viaje programado' })}</Text>
      <Text variant="bodySmall" color="secondary" className="mt-1 mb-3">
        {t('schedule.detail_body', {
          when: formatScheduledAt(ride.scheduled_at, i18n.language),
          defaultValue: '{{when}}, hora de Cuba. Te avisaremos cuando un conductor acepte.',
        })}
      </Text>
      {price && <Text variant="bodySmall" className="mb-3">{t(price.key, { ...price })}</Text>}
        {canCancelScheduledPriceRise(ride) && <Text variant="bodySmall" style={{ marginBottom: 12 }}>{t(scheduledPriceIsHigher(ride) ? 'schedule.free_price_cancel' : 'schedule.free_cancel')}</Text>}
      {unavailable || freeCancel === false ? (
        <Text variant="bodySmall" color="secondary" accessibilityRole="alert">
          {t('schedule.cancel_unavailable', {
            defaultValue: 'Todavía no puedes cancelar este viaje desde aquí. Escríbenos desde Soporte y lo cancelamos.',
          })}
        </Text>
      ) : freeCancel === true ? (
        <Button
          title={t('schedule.cancel', { defaultValue: 'Cancelar viaje' })}
          variant="outline"
          fullWidth
          loading={canceling}
          onPress={askToCancel}
        />
      ) : null}
    </Card>
  );
}
