import { Alert } from 'react-native';
import { router } from 'expo-router';
import { Button } from '@tricigo/ui/Button';
import { useRideCloseState } from '@/hooks/useRideCloseState';
import { authorizeCloseRetry, canReviewClose, loadPendingRideCloses, type PendingRideClose } from '@/services/pendingRideClose';
import { reconcilePendingRideCloses } from '@/hooks/useDriverRide';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useEffect, useSyncExternalStore } from 'react';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { getPendingTripStep, tripStepStorageError, loadPendingTripStep, subscribeTripStep, tripStepRevision } from '@/services/pendingTripStep';

/**
 * Durable feedback stays with the account and ride across sheet and tab remounts.
 *
 * `connectionNotice`: whether this mount owns the "Necesitas conexión" alert. TG-110 m3 R2: off
 * shift the home's sheet says it under "Conectarme", so the home passes false then; the trip
 * screens keep it.
 */
export function TripActionFeedback({ controls = true, onRetry, connectionNotice = true }: {
  controls?: boolean;
  onRetry?: (marker: PendingRideClose) => void;
  connectionNotice?: boolean;
}) {
  const { t } = useTranslation('driver');
  const close = useRideCloseState();
  const reachable = useOnlineStatus();
  const driverId = useDriverStore((s) => s.profile?.id);
  const trip = useDriverRideStore((s) => s.activeTrip);
  const advancing = useDriverRideStore((s) => s.isAdvancing);
  const notice = useDriverRideStore((s) => s.tripNotice);
  useSyncExternalStore(subscribeTripStep, tripStepRevision, tripStepRevision);
  useEffect(() => {
    if (!driverId) return;
    void loadPendingTripStep(driverId);
    const timer = setInterval(() => { getPendingTripStep(driverId); }, 30_000);
    return () => clearInterval(timer);
  }, [driverId]);
  const step = driverId ? getPendingTripStep(driverId) : null;
  const pending = close.markers;
  return <>
    {close.busy && <Text accessibilityRole="text" accessibilityLiveRegion="polite" accessibilityState={{ busy: true }}>{t('trip.charging')}</Text>}
    {close.storageError && <Text accessibilityRole="alert">{t('common.storage_unavailable')}</Text>}
    {connectionNotice && !reachable && <Text accessibilityRole="alert">{t('common.connection_required')}</Text>}
    {!close.busy && pending.map((marker) => <Text key={marker.attemptId} accessibilityRole="text" accessibilityLiveRegion="polite">
      {marker.rideId === trip?.id ? t(marker.phase === 'awaiting_rider' ? 'trip.finish_waiting_title' : 'trip.close_pending')
        : t('trip.close_pending_ride', { code: marker.rideId.slice(0, 8), status: t(marker.phase === 'awaiting_rider' ? 'trip.finish_waiting_title' : 'trip.close_pending') })}
    </Text>)}
    {controls && (pending.length > 0 || close.storageError) && <Button title={t('trip.check_close')} disabled={!reachable || close.busy}
      onPress={() => { if (driverId) void loadPendingRideCloses(driverId).then(() => reconcilePendingRideCloses(driverId)); }} />}
    {controls && onRetry && pending.filter((m) => m.phase !== 'awaiting_rider' && canReviewClose(m)).map((marker) => <Button key={marker.attemptId}
      title={t('trip.close_review')} disabled={!reachable || close.busy}
      onPress={() => Alert.alert(t('trip.close_review'), t('trip.close_pending'), [
        { text: t('trip.finish_confirm_no'), style: 'cancel' },
        { text: t('trip.finish_confirm_yes'), onPress: () => { void authorizeCloseRetry(marker).then((ok) => { if (ok) onRetry(marker); }); } },
      ])} />)}
    {controls && (pending.length > 0 || close.storageError) && <Button title={t('trip.finish_write_support')} variant="outline"
      onPress={() => router.push('/profile/help')} />}

    {driverId && tripStepStorageError(driverId) && <Text accessibilityRole="alert">{t('trip.step_not_saved_title')}</Text>}
    {step && trip && step.rideId === trip.id && <Text accessibilityRole="text" accessibilityLiveRegion="polite" accessibilityState={{ busy: advancing }}>
      {t(advancing ? 'trip.saving_step' : 'trip.pending_step')}
    </Text>}
    {notice && trip && notice.rideId === trip.id && <Text accessibilityRole="alert">{notice.message}</Text>}
  </>;
}
