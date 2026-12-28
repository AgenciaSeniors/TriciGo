import { Alert, View, type StyleProp, type ViewStyle } from 'react-native';
import { router } from 'expo-router';
import { Button } from '@tricigo/ui/Button';
import { useRideCloseState } from '@/hooks/useRideCloseState';
import { authorizeCloseRetry, canReviewClose, loadPendingRideCloses, type PendingRideClose } from '@/services/pendingRideClose';
import { reconcilePendingRideCloses } from '@/hooks/useDriverRide';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { TripNotice, type NoticeSurface } from './TripNotice';
import { getPendingTripStep, tripStepStorageError, loadPendingTripStep, subscribeTripStep, tripStepRevision } from '@/services/pendingTripStep';

/**
 * Durable feedback stays with the account and ride across sheet and tab remounts.
 *
 * `connectionNotice`: whether this mount may say "Necesitas conexión". TG-110 m3 R2: off shift the
 * home's sheet says it once, under "Conectarme", so the home passes false then (also with a pending
 * close: «Consultar estado», off without signal, sits right above it in the same sheet).
 */
export function TripActionFeedback({ controls = true, onRetry, surface = 'trip', style, connectionNotice = true }: {
  controls?: boolean; onRetry?: (marker: PendingRideClose) => void; surface?: NoticeSurface; style?: StyleProp<ViewStyle>;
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
  const stepPending = !!step && !!trip && step.rideId === trip.id;
  const stepNotSaved = !!driverId && !!tripStepStorageError(driverId);
  const tripNotice = notice && trip && notice.rideId === trip.id ? notice.message : null;
  const showControls = controls && (pending.length > 0 || close.storageError);
  // A step kept on the phone already says it waits for the connection, and the driver can go on.
  // Home has its own "Sin conexión": here it only explains why «Consultar estado» is off.
  const needsConnection = connectionNotice && !reachable && (surface === 'home' ? showControls : !stepPending);
  const onTrip = surface === 'trip';
  if (!close.busy && !close.storageError && !needsConnection && !pending.length && !stepNotSaved && !stepPending && !tripNotice) return null;
  return <View style={[{ gap: 8 }, style]}>
    {close.busy && <TripNotice surface={surface} tone="info" icon="sync-outline" busy text={t('trip.charging')} />}
    {close.storageError && <TripNotice surface={surface} tone="danger" alert text={t('common.storage_unavailable')} />}
    {needsConnection && <TripNotice surface={surface} icon="cloud-offline-outline" alert text={t('common.connection_required')} />}
    {!close.busy && pending.map((marker) => <TripNotice key={marker.attemptId} surface={surface} icon="time-outline" text={
      marker.rideId === trip?.id ? t(marker.phase === 'awaiting_rider' ? 'trip.finish_waiting_title' : 'trip.close_pending')
        : t('trip.close_pending_ride', { code: marker.rideId.slice(0, 8), status: t(marker.phase === 'awaiting_rider' ? 'trip.finish_waiting_title' : 'trip.close_pending') })
    } />)}
    {showControls && <Button title={t('trip.check_close')} forceDark={onTrip} disabled={!reachable || close.busy}
      onPress={() => { if (driverId) void loadPendingRideCloses(driverId).then(() => reconcilePendingRideCloses(driverId)); }} />}
    {controls && onRetry && pending.filter((m) => m.phase !== 'awaiting_rider' && canReviewClose(m)).map((marker) => <Button key={marker.attemptId}
      title={t('trip.close_review')} forceDark={onTrip} disabled={!reachable || close.busy}
      onPress={() => Alert.alert(t('trip.close_review'), t('trip.close_pending'), [
        { text: t('trip.finish_confirm_no'), style: 'cancel' },
        { text: t('trip.finish_confirm_yes'), onPress: () => { void authorizeCloseRetry(marker).then((ok) => { if (ok) onRetry(marker); }); } },
      ])} />)}
    {showControls && <Button title={t('trip.finish_write_support')} variant="outline" forceDark={onTrip}
      onPress={() => router.push('/profile/help')} />}

    {stepNotSaved && <TripNotice surface={surface} tone="danger" alert text={t('trip.step_not_saved_title')} />}
    {stepPending && <TripNotice surface={surface} tone={advancing ? 'info' : 'warning'} icon={advancing ? 'sync-outline' : 'time-outline'} busy={advancing}
      text={t(advancing ? 'trip.saving_step' : 'trip.pending_step')} />}
    {tripNotice && <TripNotice surface={surface} tone="danger" alert text={tripNotice} />}
  </View>;
}
