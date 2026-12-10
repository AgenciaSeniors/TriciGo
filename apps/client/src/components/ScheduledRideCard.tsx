import React, { useState } from 'react';
import { Alert } from 'react-native';
import Toast from 'react-native-toast-message';
import { Card } from '@tricigo/ui/Card';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { rideService } from '@tricigo/api/services/ride';
import { formatScheduledAt, isWaitingForItsTime, logger, trackEvent } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';

/** On the detail of a ride booked for later (TG-86): its hour, and the way to cancel it. */
export function ScheduledRideCard({ ride, onCanceled }: { ride: Ride; onCanceled: () => void }) {
  const { t, i18n } = useTranslation('common');
  const [canceling, setCanceling] = useState(false);
  if (!isWaitingForItsTime(ride) || !ride.scheduled_at) return null;

  const cancel = async () => {
    setCanceling(true);
    try {
      await rideService.cancelRide(ride.id, undefined, 'rider_canceled');
      trackEvent('ride_canceled', { ride_id: ride.id, reason: 'rider_canceled' });
      Toast.show({ type: 'success', text1: t('schedule.canceled', { defaultValue: 'Viaje cancelado' }) });
      onCanceled();
    } catch (err) {
      // Closed already (support, or another phone): the detail says how it ended.
      if ((err as { code?: string } | null)?.code === 'RIDE_ALREADY_CLOSED') {
        onCanceled();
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

  return (
    <Card variant="outlined" padding="md" className="mb-4">
      <Text variant="label">{t('schedule.done_title', { defaultValue: 'Viaje programado' })}</Text>
      <Text variant="bodySmall" color="secondary" className="mt-1 mb-3">
        {t('schedule.detail_body', {
          when: formatScheduledAt(ride.scheduled_at, i18n.language),
          defaultValue: '{{when}}, hora de Cuba. Empezaremos a buscar conductor poco antes.',
        })}
      </Text>
      <Button
        title={t('schedule.cancel', { defaultValue: 'Cancelar viaje' })}
        variant="outline"
        fullWidth
        loading={canceling}
        onPress={() =>
          Alert.alert(
            t('schedule.cancel', { defaultValue: 'Cancelar viaje' }),
            t('schedule.cancel_ask', { defaultValue: '¿Cancelar este viaje programado? Es gratis.' }),
            [
              { text: t('schedule.cancel_keep', { defaultValue: 'No, dejarlo' }), style: 'cancel' },
              { text: t('schedule.cancel', { defaultValue: 'Cancelar viaje' }), style: 'destructive', onPress: () => { void cancel(); } },
            ],
          )
        }
      />
    </Card>
  );
}
