import { useGuestRidesEnabled, useRideGuestLabel } from '@tricigo/api';
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { View, Pressable, Alert } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import Toast from 'react-native-toast-message';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Avatar } from '@tricigo/ui/Avatar';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { useTranslation } from '@tricigo/i18n';
import { rideService } from '@tricigo/api/services/ride';
import { disputeService, lostItemService, deliveryService, blockService } from '@tricigo/api';
import type { DeliveryDetails } from '@tricigo/api';
import { locationService } from '@tricigo/api/services/location';
import { useFeatureFlag } from '@tricigo/api/hooks/useFeatureFlag';
import { useRideReviewCheck } from '@tricigo/api/hooks/useRideReviewCheck';
import { useRideSplitRows } from '@tricigo/api/hooks/useRideSplitRows';
import { useRideFareRecord } from '@tricigo/api/hooks/useRideFareRecord';
import { isUsableUsdCupRate, formatTRC, formatCUP, formatUSD, cupToUsd, triggerHaptic, logger, formatTimestamp, buildShareUrl, rideFareBreakdown, fareFigure, sayFigure, getErrorMessage, requesterOwnPayment, settledSplitFare, isCompanyChargeUnknown, formatPhoneForDisplay, cancellationReasonText, rideAmountFormatter, rideAmountsInTriciCoin } from '@tricigo/utils';
import { shareRideLink } from '@/lib/sharedTrip';
import { useShownAddress } from '@/lib/useShownAddress';
import { rideShareDeps } from '@/lib/rideShareDeps';
import { Ionicons } from '@expo/vector-icons';
import type { RideWithDriver, RideLocationEvent, RideDispute, LostItem } from '@tricigo/types';
import { RideMapView } from '@/components/RideMapView';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { StatusBadge } from '@tricigo/ui/StatusBadge';
import { RouteSummary } from '@tricigo/ui/RouteSummary';
import { useRideStops, useStopPoints } from '@/hooks/useRideStops';
import { askUntilAnswered } from '@/lib/askUntilAnswered';
import { useConnectivity } from '@/hooks/useConnectivity';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { DeliveryProofCard } from '@/components/DeliveryProofCard';
import { FareLines } from '@/components/FareLines';
import { useResponsive } from '@tricigo/ui/hooks/useResponsive';
import { colors } from '@tricigo/theme';
import { SkeletonCard } from '@tricigo/ui/Skeleton';
import { useAuth } from '@/lib/useAuth';
import { RateDriverCard } from '@/components/RateDriverCard';
import { ScheduledRideCard } from '@/components/ScheduledRideCard';
import { isWaitingForItsTime } from '@tricigo/utils';
import { buildRideDetailRoute, rideDetailDuration, durationMinutes } from '@/lib/rideDetail';

type LostItemRead =
  | { state: 'idle' | 'loading' | 'failed' | 'retrying' }
  | { state: 'loaded'; item: LostItem | null };

/** One page for each ride: another id in the same place never keeps what was read of the one before. */
export default function RideDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <RideDetail key={id} />;
}

function RideDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation('rider');
  const { t: tc } = useTranslation('common');
  const { shownAddress } = useShownAddress();
  const { isTablet } = useResponsive();
  const { userId } = useAuth();
  // R6-08: the ride detail listed only pickup → dropoff, without its stops.
  const stops = useRideStops(id, (n) => t('ride.stop_n', { n, defaultValue: 'Parada {{n}}' }));
  const waypointLocations = useStopPoints(stops);

  const STATUS_LABEL: Record<string, string> = {
    searching: t('ride.searching_driver'),
    accepted: t('ride.status_accepted'),
    driver_en_route: t('ride.status_driver_en_route'),
    arrived_at_pickup: t('ride.status_arrived_at_pickup'),
    in_progress: t('ride.status_in_progress'),
    completed: t('ride.timestamp_completed'),
    canceled: t('ride.timestamp_canceled'),
    // A completed ride under review: its history row opens this screen.
    disputed: t('rides_history.disputed', { defaultValue: 'En disputa' }),
  };

  const disputesEnabled = useFeatureFlag('formal_disputes_enabled');
  const lostFoundEnabled = useFeatureFlag('lost_and_found_enabled');

  const [ride, setRide] = useState<RideWithDriver | null>(null);
  const guestEnabled = useGuestRidesEnabled();
  const guest = useRideGuestLabel(ride, userId, guestEnabled);
  const { rows: splitRows } = useRideSplitRows(ride?.is_split && userId === ride.customer_id ? ride.id : undefined, ride?.status);
  const fareRecord = useRideFareRecord(ride);
  const [dispute, setDispute] = useState<RideDispute | null>(null);
  // TG-214: a read that failed is not "no report". Only a successful read that
  // found nothing offers to report a lost item.
  const [lostRead, setLostRead] = useState<LostItemRead>({ state: 'idle' });
  const lostItem = lostRead.state === 'loaded' ? lostRead.item : null;
  // Every read takes a number; only the newest one may change the screen, so a
  // late answer of an older read never replaces a newer one. A read started by
  // a load that is no longer current (the screen moved to another ride while it
  // waited) never takes a number at all, and is checked again after the await.
  const lostReadSeq = useRef(0);
  // The ride the route shows now: a read for any other ride id never lands.
  const shownRideId = useRef(id);
  shownRideId.current = id;
  const readLostItem = useCallback(async (
    rideId: string,
    mode: 'first' | 'retry' | 'refresh',
    isCurrent: () => boolean = () => true,
  ) => {
    const forShownRide = () => rideId === shownRideId.current && isCurrent();
    if (!forShownRide()) return;
    const seq = ++lostReadSeq.current;
    const stillMine = () => seq === lostReadSeq.current && forShownRide();
    if (mode === 'first') setLostRead({ state: 'loading' });
    if (mode === 'retry') setLostRead({ state: 'retrying' });
    try {
      const item = await lostItemService.getLostItemByRide(rideId);
      if (stillMine()) setLostRead({ state: 'loaded', item });
    } catch (err) {
      if (!stillMine()) return;
      logger.warn('Lost item read failed', { rideId, error: String(err) });
      // A refresh that fails keeps what the screen already knew.
      setLostRead((held) => (mode === 'refresh' && held.state === 'loaded' ? held : { state: 'failed' }));
    }
  }, []);
  /** The trail the map draws, with the ride it is of. */
  const [trail, setTrail] = useState<{ rideId: string; points: { latitude: number; longitude: number }[] | null } | null>(null);
  const [loading, setLoading] = useState(true);
  // P34: the read got no answer. That is not a ride that does not exist.
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const askedFor = useRef<string | null>(null);
  // BUG-G1b: when the ride is a delivery (ride_mode='cargo'), the rider
  // needs to see the 4-digit OTP so they can hand it to the recipient.
  // The driver will ask for it at drop-off to validate via validate_delivery_otp.
  // delivery_details is loaded separately because RideWithDriver doesn't
  // include it — RLS allows the customer to read it for their own rides.
  const [delivery, setDelivery] = useState<DeliveryDetails | null>(null);
  const deliveryDetails = ride?.id === id && delivery?.ride_id === id ? delivery : null;
  const deliveryRead = useRef<{ id: string; state: 'pending' | 'failed' | 'loaded' } | null>(null);
  const readDelivery = useCallback(async (rideId: string) => {
    if (shownRideId.current !== rideId) return;
    // Claim synchronously so focus and connectivity cannot start two retries.
    const request = { id: rideId, state: 'pending' } as const;
    deliveryRead.current = request;
    try {
      const details = await deliveryService.getDeliveryDetails(rideId);
      if (deliveryRead.current !== request || shownRideId.current !== rideId) return;
      // A successful empty result is final. Never display a different recipient.
      deliveryRead.current = { id: rideId, state: 'loaded' };
      setDelivery(details?.ride_id === rideId ? details : null);
    } catch {
      if (deliveryRead.current === request) deliveryRead.current = { id: rideId, state: 'failed' };
    }
  }, []);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const readSeq = lostReadSeq;
    const proof = deliveryRead;
    setDelivery(null);
    // Nothing of the ride before is shown as this one's while it is read, or if it cannot be.
    // The same ride asked for again keeps its page, with its button turning.
    if (askedFor.current !== id) {
      askedFor.current = id;
      setLoading(true);
      setLoadFailed(false);
    }
    setRide((held) => (held?.id === id ? held : null));

    async function load() {
      try {
        const rideData = await rideService.getRideWithDriver(id);
        if (!cancelled) {
          setRide(rideData);
          setLoadFailed(false);

          // Fetch dispute status if exists
          if (rideData && (rideData.status === 'completed' || rideData.status === 'disputed')) {
            try {
              const d = await disputeService.getDisputeByRide(id);
              if (!cancelled) setDispute(d);
            } catch { /* no dispute */ }
          }
          // R1: the screen may have moved to another ride while the dispute
          // read waited; nothing below may write the state of that ride.
          if (cancelled) return;

          // Fetch lost item if ride is completed
          if (rideData && rideData.status === 'completed') {
            await readLostItem(id, 'first', () => !cancelled);
            if (cancelled) return;
          }

          // Fetch delivery details when this is a cargo ride. We need
          // the OTP column too so the customer can share it with the
          // recipient — getDeliveryDetails() returns it for the customer
          // (and admins) and masks it for the driver (00511).
          if (rideData?.id === id && rideData.ride_mode === 'cargo') {
            void readDelivery(id);
          }
        }
      } catch (err) {
        // An error of the server is an object: String() says nothing of it.
        logger.error('Error loading ride detail', { error: err instanceof Error ? err.message : JSON.stringify(err) });
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) {
          setLoading(false);
          setRetrying(false);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
      // An answer for the ride this screen no longer shows never lands.
      readSeq.current++;
      lastRead.current++;
      proof.current = null;
    };
  }, [id, attempt, readLostItem, readDelivery]);
  const loadAgain = useCallback(() => {
    setRetrying(true);
    setAttempt((n) => n + 1);
  }, []);

  // Read again what is on screen. A failure keeps it, and only the last read
  // counts: an older one would bring back a canceled ride.
  const lastRead = useRef(0);
  const refreshRide = useCallback(() => {
    if (!id) return;
    const read = ++lastRead.current;
    rideService.getRideWithDriver(id)
      .then((fresh) => { if (fresh && read === lastRead.current) setRide(fresh); })
      .catch(() => { /* the next read */ });
  }, [id]);

  // TG-82: a rider who had the app closed when the ride ended never saw the
  // end-of-ride screen, so the detail offers the rating. The server rule
  // (rev_insert / can_review_ride) only asks for a completed ride rated once
  // by its rider; it has no time window.
  const rideStatus = ride?.status;
  // TG-82: the trip part of the trail, framed by the pickup and dropoff pins, with only drawable points.
  const trailEnds = ride?.id === id && (rideStatus === 'completed' || rideStatus === 'canceled') ? ride : null;
  const hasTrail = trailEnds !== null;
  useEffect(() => {
    if (!id || !trailEnds) return;
    return askUntilAnswered(
      () => locationService.getRideLocationEvents(id),
      (events) => setTrail({ rideId: id, points: buildRideDetailRoute(trailEnds.pickup_location, trailEnds.dropoff_location, events as RideLocationEvent[]) }),
    );
    // A ride that is over does not move: read again, it brings the same ends in a new object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, hasTrail]);
  const routeCoords = trail?.rideId === id ? trail.points : null;
  const driverUserId = ride?.driver_user_id ?? null;
  const review = useRideReviewCheck(id, rideStatus === 'completed' && driverUserId ? userId : null);
  const { checkAgain: checkReviewAgain } = review;

  // A read that failed hid the rating until the screen was opened again
  // (TG-131): ask again when the screen, the app or the connection comes back.
  // Who drove is a read of its own, and the rating needs it.
  const driverMissing = rideStatus === 'completed' && !!ride?.driver_id && !driverUserId;
  // TG-215: the lost item of this ride is read again when the screen comes
  // back, once a first read has finished, so a return arranged meanwhile shows.
  const lostReadDone = lostRead.state === 'loaded' || lostRead.state === 'failed';
  const completedShipment = ride?.id === id && ride?.ride_mode === 'cargo' && rideStatus === 'completed';
  const missed = !ride && loadFailed && !retrying;
  // The connection came back while the first question waited to fail: it is asked once more.
  const backMeanwhile = useRef(false);
  useEffect(() => {
    if (!missed || !backMeanwhile.current) return;
    backMeanwhile.current = false;
    loadAgain();
  }, [missed, loadAgain]);
  const readAgain = useCallback(() => {
    if (missed) loadAgain();
    const proof = deliveryRead.current;
    if (completedShipment && proof?.id === id && proof.state === 'failed') void readDelivery(id);
    checkReviewAgain();
    if (id && rideStatus === 'completed' && lostReadDone) void readLostItem(id, 'refresh');
    if (driverMissing) refreshRide();
  }, [missed, loadAgain, checkReviewAgain, id, completedShipment, readDelivery, driverMissing, rideStatus, lostReadDone, readLostItem, refreshRide]);
  useRefreshOnFocus(readAgain);
  const { isConnected } = useConnectivity();
  const wasConnected = useRef(isConnected);
  useEffect(() => {
    const cameBack = isConnected && !wasConnected.current;
    wasConnected.current = isConnected;
    if (!cameBack) return;
    backMeanwhile.current = !ride && !missed;
    readAgain();
  }, [isConnected, readAgain, ride, missed]);

  const handleCopyRideId = useCallback(async () => {
    if (!id) return;
    await Clipboard.setStringAsync(id);
    Toast.show({ type: 'success', text1: t('common:copied') });
    triggerHaptic('light');
  }, [id, t]);

  if (loading) {
    return (
      <Screen bg="cuban" padded>
        <View className="pt-4">
          <SkeletonCard lines={2} />
          <SkeletonCard lines={3} />
          <SkeletonCard lines={4} />
        </View>
      </Screen>
    );
  }

  // While it is asked for again, until everything is read, as the first time: a ride with its dispute
  // still on its way offered to report a problem.
  if (!ride || retrying) {
    return (
      <Screen bg="cuban" padded>
        <View className="pt-4">
          <ScreenHeader title="" onBack={() => router.back()} />
          {loadFailed || retrying ? (
            <ErrorState
              icon="cloud-offline-outline"
              title={tc('errors.ride_load_failed')}
              description={tc('errors.ride_load_failed_desc')}
              onRetry={loadAgain}
              retrying={retrying}
            />
          ) : (
            <EmptyState icon="search-outline" title={t('ride.not_found')} />
          )}
        </View>
      </Screen>
    );
  }

  // TG-36: the total is rideCharge's: charged (with the tip), estimated, a fee or nothing.
  const fare = rideFareBreakdown(ride, fareRecord);
  const fareCup = fare.totalCup;
  const splitFare = settledSplitFare(ride, splitRows ?? []);
  // What the requester paid from the wallet and in cash; with invitees, their own part only.
  const ownPayment = fare.kind === 'charged' && ride.payment_method === 'mixed' ? requesterOwnPayment(ride, splitRows ?? null) : null;
  // TG-102: the CUP number in the ride's unit, as on every other screen of the ride. Never
  // final_fare_trc: rides completed before 00379 hold USD cents there (466 for 4,568 CUP).
  const fmtAmount = rideAmountFormatter(ride);
  const paymentLabel = ride.payment_method === 'corporate' ? t('payment.corporate_account') : t(`payment.${ride.payment_method}`, { defaultValue: 'TropiPay' });
  const isCompleted = ride.status === 'completed';
  // Where the push of a ride its company stopped paying leads (TG-492). The other reasons are not shown here:
  // what an admin types when canceling may be an internal note (TG-95).
  const cancelReason = ride.cancellation_reason === 'company_no_longer_pays' ? cancellationReasonText(ride.cancellation_reason, t, ride) : null;
  const canReportLostItem = lostRead.state === 'loaded' && !lostRead.item;
  const duration = rideDetailDuration(ride);

  // Both shares send the tracking link, so they store the "shared" mark the
  // active ride screen reads (R2-06).
  const handleShare = () => {
    if (ride.share_token) {
      shareRideLink(ride.id, { message: buildShareUrl(ride.share_token) }, rideShareDeps())
        .catch(() => { /* dismissed or no app */ });
    }
  };

  // Share the delivery tracking link + OTP with the recipient via the
  // OS share sheet (WhatsApp, SMS, etc.). Combines the public tracking
  // URL with the 4-digit code so a single message gives the recipient
  // everything they need to follow the ride and hand the code to the
  // driver at drop-off.
  const handleShareDeliveryOtp = async () => {
    if (!ride.share_token || !deliveryDetails?.delivery_otp) return;
    const trackUrl = buildShareUrl(ride.share_token);
    const message = t('delivery.otp_share_message', {
      defaultValue: 'TriciGo: te envío un paquete. Sigue el viaje aquí: {{url}}\n\nCódigo para recibirlo: {{otp}}',
      url: trackUrl,
      otp: deliveryDetails.delivery_otp,
    });
    try {
      await shareRideLink(ride.id, { message }, rideShareDeps());
      triggerHaptic('light');
    } catch {
      // dismissed or no app
    }
  };

  const handleCopyOtp = async () => {
    if (!deliveryDetails?.delivery_otp) return;
    await Clipboard.setStringAsync(deliveryDetails.delivery_otp);
    Toast.show({ type: 'success', text1: t('delivery.otp_copied', { defaultValue: 'Código copiado' }) });
    triggerHaptic('light');
  };

  // QA R9-05: once delivered, the detail shows who received the package, when the code was
  // confirmed and the photo. Before, the delivery block disappeared with the ride.
  const isCargoDelivered = ride.ride_mode === 'cargo' && ride.status === 'completed';
  const isCargoActive = ride.ride_mode === 'cargo'
    && ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'].includes(ride.status);

  return (
    <Screen scroll bg="cuban" padded>
      <View className="pt-4 pb-8">
        {/* Header */}
        <ScreenHeader
          title={t('ride.ride_detail', { defaultValue: 'Detalle del viaje' })}
          onBack={() => router.back()}
        />

        {guest.isGuest && <Text color="secondary">
          {t('guest_ride.guest_ride')}{guest.name ? ' ' + guest.name : ''}
        </Text>}
        {/* The status goes beside the date and not beside the title: with large text on a small phone it left the title
            the width of a few letters. */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
          <Text variant="bodySmall" color="secondary">{formatTimestamp(ride.created_at, 'absolute')}</Text>
          <StatusBadge
            label={isWaitingForItsTime(ride) ? t('ride.scheduled_for', { defaultValue: 'Programado' }) : STATUS_LABEL[ride.status] ?? ride.status}
            variant={isCompleted ? 'success' : isWaitingForItsTime(ride) || ride.status === 'disputed' ? 'warning' : 'error'}
          />
        </View>

        {/* Ride ID with copy */}
        <View className="flex-row items-center mb-2">
          <Text variant="caption" color="tertiary">ID: {id?.substring(0, 8)}</Text>
          <Pressable onPress={handleCopyRideId} hitSlop={8} className="ml-2" accessibilityRole="button" accessibilityLabel={tc('copy_ride_id', { defaultValue: 'Copiar ID del viaje' })}>
            <Ionicons name="copy-outline" size={16} color={colors.neutral[400]} />
          </Pressable>
        </View>

        {/* Map */}
        <RideMapView
          pickupLocation={ride.pickup_location}
          dropoffLocation={ride.dropoff_location}
          routeCoordinates={routeCoords}
          waypointLocations={waypointLocations}
          height={isTablet ? 300 : 180}
        />
        <View className="h-4" />

        <ScheduledRideCard
          ride={ride}
          onRefresh={refreshRide}
        />

        {/* Route */}
        <Card variant="outlined" padding="md" className="mb-4">
          <RouteSummary
            pickupAddress={shownAddress(ride.pickup_address)}
            dropoffAddress={shownAddress(ride.dropoff_address)}
            pickupLabel={t('ride.pickup')}
            dropoffLabel={t('ride.dropoff')}
            waypoints={stops}
          />
        </Card>

        {/* Delivery OTP — visible during active cargo rides so the
            customer can share the code with the recipient before the
            driver arrives. Bonus: surfaces recipient + package info. */}
        {isCargoDelivered && deliveryDetails && <DeliveryProofCard details={deliveryDetails} />}

        {isCargoActive && deliveryDetails && (
          <Card variant="elevated" padding="lg" className="mb-4">
            <View className="flex-row items-center mb-2">
              <Ionicons name="cube" size={18} color={colors.brand.orange} />
              <Text variant="label" className="ml-2">
                {t('delivery.share_with_recipient', { defaultValue: 'Comparte con el destinatario' })}
              </Text>
            </View>
            {deliveryDetails.delivery_otp && (
              <>
                <Text variant="caption" color="secondary" className="mb-2">
                  {t('delivery.otp_helper', {
                    defaultValue: 'El conductor pedirá este código al destinatario para confirmar la entrega.',
                  })}
                </Text>
                <Pressable
                  onPress={handleCopyOtp}
                  className="bg-primary-50 dark:bg-cuban-dark-elev2 rounded-lg py-4 mb-3 items-center"
                  accessibilityRole="button"
                  accessibilityLabel={t('delivery.otp_copy', { defaultValue: 'Copiar código' })}
                >
                  <Text
                    variant="h1"
                    color="accent"
                    className="font-bold tracking-widest"
                    style={{ letterSpacing: 8 }}
                  >
                    {deliveryDetails.delivery_otp}
                  </Text>
                  {/* As wide as the box: with the width of its words, Android left the last one out ("Toca para"). */}
                  <Text variant="caption" color="secondary" className="mt-1" style={{ alignSelf: 'stretch', textAlign: 'center' }}>
                    {t('delivery.tap_to_copy', { defaultValue: 'Toca para copiar' })}
                  </Text>
                </Pressable>
              </>
            )}
            {ride.share_token && (
              <Button
                title={t('delivery.share_link_and_otp', { defaultValue: 'Compartir enlace y código' })}
                onPress={handleShareDeliveryOtp}
                size="lg"
                fullWidth
              />
            )}
            {deliveryDetails.recipient_name && (
              <View className="flex-row justify-between mt-3 pt-3 border-t border-neutral-200 dark:border-cuban-dark-border">
                <Text variant="caption" color="secondary">
                  {t('delivery.recipient', { defaultValue: 'Destinatario' })}
                </Text>
                <Text variant="caption" className="font-semibold">{deliveryDetails.recipient_name}</Text>
              </View>
            )}
            {deliveryDetails.recipient_phone && (
              <View className="flex-row justify-between mt-1">
                <Text variant="caption" color="secondary">
                  {t('delivery.recipient_phone', { defaultValue: 'Teléfono' })}
                </Text>
                <Text variant="caption">{formatPhoneForDisplay(deliveryDetails.recipient_phone)}</Text>
              </View>
            )}
          </Card>
        )}

        {/* Driver info */}
        {ride.driver_name && (
          <Card variant="filled" padding="md" className="mb-4">
            <Text variant="label" className="mb-2">{t('ride.driver_info', { defaultValue: 'Información del conductor' })}</Text>
            <View className="flex-row items-center" accessible={true} accessibilityLabel={t('a11y.driver_info', { ns: 'common', name: ride.driver_name, rating: ride.driver_rating != null ? Number(ride.driver_rating).toFixed(1) : '—', vehicle: `${ride.vehicle_make ?? ''} ${ride.vehicle_model ?? ''} ${ride.vehicle_plate ?? ''}`.trim() })}>
              <View className="mr-3">
                <Avatar uri={ride.driver_avatar_url} name={ride.driver_name} size={40} decorative />
              </View>
              <View className="flex-1">
                <Text variant="body" className="font-semibold">{ride.driver_name}</Text>
                {ride.driver_rating != null && (
                  <Text variant="caption" color="secondary">★ {Number(ride.driver_rating).toFixed(1)}</Text>
                )}
              </View>
              {ride.vehicle_plate && (
                <View>
                  <Text variant="caption" color="secondary">
                    {ride.vehicle_make} {ride.vehicle_model}
                  </Text>
                  <Text variant="caption" className="font-semibold">{ride.vehicle_plate}</Text>
                </View>
              )}
            </View>
          </Card>
        )}

        {ride.driver_user_id && (
          <Button
            title={t('ride.view_driver_profile')}
            variant="outline"
            onPress={() => router.push(`/driver-profile/${ride.driver_user_id}?rideId=${ride.id}`)}
            className="mb-4"
          />
        )}

        {/* Fare breakdown */}
        <Card variant="elevated" padding="lg" className="mb-4">
          <Text variant="h4" className="mb-3">{t('ride.fare_breakdown')}</Text>

          {/* TG-36: the lines and reasons of every other place that shows this price. A ride
              nobody paid has none (TG-123). */}
          {fare.lines.length > 0 && (
            <>
              <FareLines fare={fare} tricicoin={rideAmountsInTriciCoin(ride)} always />
              <View className="h-px bg-neutral-200 dark:bg-cuban-dark-border my-3" />
            </>
          )}
          <View className="flex-row justify-between items-end">
            {/* TG-102 R1-04: the label gives way so the total keeps its line. */}
            <Text variant="h4" style={{ flexShrink: 1, marginRight: 8 }}>
              {fare.kind === 'not_charged' ? tc('ride_charge.not_charged')
                : fare.kind === 'cancellation_fee' ? tc('ride_charge.cancellation_fee')
                : splitFare ? t('ride.split_your_share')
                : fare.kind === 'estimated' ? tc('fare_detail.total_estimated')
                : ride.is_split || isCompanyChargeUnknown(ride) ? t('ride.split_ride_total') : tc('fare_detail.total_charged')}
            </Text>
            {fare.kind !== 'not_charged' && <View className="items-end" style={{ flexShrink: 0, maxWidth: '65%' }}>
              {/* TG-102 R1-04: one line; on a narrow phone or with large text it shrinks to fit
                  instead of breaking the value from its unit. */}
              <Text variant="h3" color="accent" testID="ride-detail-total" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                {sayFigure(fareFigure(fare.kind, splitFare?.requesterTrc ?? fareCup), splitFare || ride.is_split ? formatCUP : fmtAmount)}
              </Text>
              {(splitFare || isUsableUsdCupRate(ride.exchange_rate_usd_cup)) && <Text variant="caption" color="secondary">
                {/* BUG-fare-trc-usd: usar cupToUsd(CUP, rate). `fareTrc` viene de
                    `riderChargedTotalTrc(ride)` que retorna `final_fare_trc + tip`,
                    en USD-cents en los viajes legados (antes de 00379) \u2014 pasarlo a trcToUsd da ~5.5\u00d7 chico. */}
                {splitFare ? <>{t('ride.split_ride_total')} {formatCUP(fareCup)}</>
                  : isUsableUsdCupRate(ride.exchange_rate_usd_cup) && <>≈ {formatUSD(cupToUsd(fareCup, ride.exchange_rate_usd_cup))}</>}
              </Text>}
            </View>}
          </View>
          {ownPayment && (
            <Text variant="caption" color="secondary" className="mt-2">
              {t('ride.paid_mixed', { wallet: formatCUP(ownPayment.walletCup), cash: formatCUP(ownPayment.cashCup) })}
            </Text>
          )}
          {splitRows?.map((split) => split.payment_status === 'paid' && split.amount_trc != null && (
            <View key={split.id} className="flex-row justify-between pt-2">
              <Text variant="caption">{split.user_name || formatPhoneForDisplay(split.user_phone) || '…'}</Text>
              <Text variant="caption">{t('ride.split_wallet_charge')}: {formatCUP(split.amount_trc)}</Text>
            </View>
          ))}
        </Card>

        {/* Trip stats */}
        {(ride.actual_distance_m != null || ride.estimated_distance_m > 0) && (
          <Card variant="outlined" padding="md" className="mb-4">
            <Text variant="label" className="mb-2">{t('ride.trip_stats', { defaultValue: 'Estadísticas del viaje' })}</Text>
            <View className="flex-row gap-6">
              <View accessible={true} accessibilityLabel={t('a11y.stat_distance', { ns: 'common', value: `${((ride.actual_distance_m ?? ride.estimated_distance_m) / 1000).toFixed(1)} km` })}>
                <Text variant="caption" color="secondary">{t('ride.distance')}</Text>
                <Text variant="body" className="font-semibold">
                  {((ride.actual_distance_m ?? ride.estimated_distance_m) / 1000).toFixed(1)} km
                </Text>
              </View>
              {/* TG-82: a completed ride shows how long it really took, not the estimate. */}
              {duration && (
                <View accessible={true} accessibilityLabel={t('a11y.stat_duration', { ns: 'common', value: `${durationMinutes(duration.seconds)} min` })}>
                  <Text variant="caption" color="secondary">{duration.actual ? t('ride.duration') : t('ride.eta')}</Text>
                  <Text variant="body" className="font-semibold">
                    {durationMinutes(duration.seconds)} min
                  </Text>
                </View>
              )}
              <View accessible={true} accessibilityLabel={t('a11y.stat_payment', { ns: 'common', value: paymentLabel })}>
                <Text variant="caption" color="secondary">{t('ride.payment_method')}</Text>
                <Text variant="body" className="font-semibold">
                  {paymentLabel}
                </Text>
              </View>
            </View>
          </Card>
        )}

        {/* Timestamps */}
        <Card variant="outlined" padding="md" className="mb-6">
          <Text variant="label" className="mb-2">{t('ride.timestamps', { defaultValue: 'Tiempos' })}</Text>
          <View className="flex-row justify-between mb-1" accessible={true} accessibilityLabel={`${t('ride.timestamp_created')}: ${formatTimestamp(ride.created_at, 'absolute')}`}>
            <Text variant="caption" color="secondary">{t('ride.timestamp_created')}</Text>
            <Text variant="caption">{formatTimestamp(ride.created_at, 'absolute')}</Text>
          </View>
          {ride.accepted_at && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="secondary">{t('ride.timestamp_accepted')}</Text>
              <Text variant="caption">{formatTimestamp(ride.accepted_at, 'absolute')}</Text>
            </View>
          )}
          {ride.pickup_at && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="secondary">{t('ride.timestamp_pickup')}</Text>
              <Text variant="caption">{formatTimestamp(ride.pickup_at, 'absolute')}</Text>
            </View>
          )}
          {ride.completed_at && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="secondary">{t('ride.timestamp_completed')}</Text>
              <Text variant="caption">{formatTimestamp(ride.completed_at, 'absolute')}</Text>
            </View>
          )}
          {ride.canceled_at && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="secondary">{t('ride.timestamp_canceled')}</Text>
              <Text variant="caption">{formatTimestamp(ride.canceled_at, 'absolute')}</Text>
            </View>
          )}
          {cancelReason && (
            <Text variant="caption" color="secondary">{t('ride.cancel_reason_line', { reason: cancelReason })}</Text>
          )}
        </Card>

        {isCompleted && review.state === 'failed' && (
          <Card variant="elevated" padding="lg" className="mb-4">
            <Text variant="bodySmall" color="secondary" className="mb-3">{t('ride.review_check_failed')}</Text>
            <Button title={tc('retry')} variant="outline" size="sm" onPress={checkReviewAgain} loading={review.checking} />
          </Card>
        )}

        {isCompleted && review.state === 'kept' && (
          <Card variant="elevated" padding="lg" className="mb-4">
            <Text variant="h4" className="mb-1">{tc('offline_banner.review_already')}</Text>
            <Text variant="bodySmall" color="secondary">{tc('offline_banner.queued_note')}</Text>
          </Card>
        )}

        {isCompleted && review.state === 'open' && userId && ride.driver_user_id && (
          <RateDriverCard
            rideId={ride.id}
            reviewerId={userId}
            driverUserId={ride.driver_user_id}
            driverName={ride.driver_name}
            onRated={review.markRated}
          />
        )}

        {/* Dispute status card */}
        {/* The `!` on these three cards is load-bearing: NativeWind breaks ties by
            stylesheet order, and Tailwind emits most of these colors before the
            Card variant's own bg-white / bg-neutral-* / border-neutral-*. Keep light
            and dark paired: an unpaired `!` light class also wins in dark mode. */}
        {dispute && (
          <Card variant="outlined" padding="md" className="mb-4 !border-orange-200 dark:!border-orange-800 !bg-orange-50 dark:!bg-orange-900/30">
            {/* The driver can open one too (TG-496). */}
            <Text variant="label" className="mb-1">{t(dispute.opened_by === userId ? 'dispute.your_dispute' : 'dispute.title')}</Text>
            <View className="flex-row items-center justify-between">
              <Text variant="bodySmall" color="secondary">
                {t(`dispute.reason_${dispute.reason}`)}
              </Text>
              <StatusBadge
                label={t(`dispute.status_${dispute.status}`)}
                variant={
                  dispute.status === 'resolved_rider'
                    ? 'success'
                    : dispute.status === 'resolved_driver'
                      ? 'error'
                      : 'warning'
                }
              />
            </View>
            {dispute.resolution_notes && (
              <View className="mt-2 pt-2 border-t border-orange-200 dark:border-orange-800">
                <Text variant="caption" color="secondary">{t('dispute.resolution_notes')}</Text>
                <Text variant="bodySmall">{dispute.resolution_notes}</Text>
              </View>
            )}
            {dispute.refund_amount_trc != null && dispute.refund_amount_trc > 0 && (
              <View className="mt-1">
                <Text variant="caption" color="secondary">
                  {t('dispute.refund_amount')}: {formatTRC(dispute.refund_amount_trc)}
                </Text>
              </View>
            )}
          </Card>
        )}

        {/* Lost item status card */}
        {lostItem && (
          <Card variant="outlined" padding="md" className="mb-4 !border-amber-200 dark:!border-amber-800 !bg-amber-50 dark:!bg-amber-900/30">
            <Text variant="label" className="mb-1">{t('lost_found.title')}</Text>
            <View className="flex-row items-center justify-between">
              <Text variant="bodySmall" color="secondary">
                {t(`lost_found.category_${lostItem.category}`)}
              </Text>
              <StatusBadge
                label={t(`lost_found.status_${lostItem.status}`)}
                variant={lostItem.status === 'returned' ? 'success' : lostItem.status === 'closed' || lostItem.status === 'not_found' ? 'error' : 'warning'}
              />
            </View>
            {lostItem.driver_found === true && lostItem.return_location && (
              <View className="mt-2 pt-2 border-t border-amber-200 dark:border-amber-800">
                <Text variant="caption" color="secondary">{t('lost_found.return_location')}</Text>
                <Text variant="bodySmall">{lostItem.return_location}</Text>
              </View>
            )}
            {lostItem.return_fee_cup != null && lostItem.return_fee_cup > 0 && (
              <View className="mt-1">
                <Text variant="caption" color="secondary">
                  {t('lost_found.return_fee')}: {formatCUP(lostItem.return_fee_cup)}
                </Text>
              </View>
            )}
          </Card>
        )}

        {isCompleted && (lostRead.state === 'failed' || lostRead.state === 'retrying') && (
          <Card variant="elevated" padding="lg" className="mb-4">
            <Text variant="bodySmall" color="secondary" className="mb-3">{t('lost_found.read_failed')}</Text>
            <Button
              title={tc('retry')}
              variant="outline"
              size="sm"
              onPress={() => { void readLostItem(ride.id, 'retry'); }}
              loading={lostRead.state === 'retrying'}
            />
          </Card>
        )}

        {/* Prominent action CTAs for completed rides */}
        {isCompleted && (!dispute || canReportLostItem) && (
          <Card variant="elevated" padding="lg" className="mb-4 !bg-neutral-50 dark:!bg-cuban-dark-elev1">
            <View className="gap-3">
              {!dispute && (
                <Pressable
                  onPress={() => disputesEnabled
                    ? router.push(`/ride/dispute/${id}`)
                    : router.push({ pathname: '/profile/help', params: { newTicket: 'ride_issue', rideId: ride.id } })}
                  className="flex-row items-center bg-white dark:bg-cuban-dark-elev2 border border-orange-200 dark:border-orange-800 rounded-xl px-4 py-3.5"
                  accessibilityRole="button"
                  accessibilityLabel={t('ride.report_issue')}
                >
                  <Ionicons name="warning-outline" size={22} color={colors.primary[500]} />
                  <Text variant="body" className="font-semibold ml-3 flex-1">{t('ride.report_issue')}</Text>
                  <Ionicons name="chevron-forward" size={20} color={colors.neutral[400]} />
                </Pressable>
              )}
              {canReportLostItem && (
                <Pressable
                  onPress={() => lostFoundEnabled && ride.driver_user_id
                    ? router.push(`/ride/lost-item/${id}?driverId=${ride.driver_user_id}`)
                    : router.push({ pathname: '/profile/help', params: { newTicket: 'lost_item', rideId: ride.id } })}
                  className="flex-row items-center bg-white dark:bg-cuban-dark-elev2 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3.5"
                  accessibilityRole="button"
                  accessibilityLabel={t('ride.lost_item')}
                >
                  <Ionicons name="search-outline" size={22} color={colors.primary[500]} />
                  <Text variant="body" className="font-semibold ml-3 flex-1">{t('ride.lost_item')}</Text>
                  <Ionicons name="chevron-forward" size={20} color={colors.neutral[400]} />
                </Pressable>
              )}
            </View>
          </Card>
        )}

        {/* Share button */}
        {ride.share_token && (
          <Button
            title={t('ride.share_ride')}
            variant="outline"
            size="lg"
            fullWidth
            onPress={handleShare}
          />
        )}

        {/* Block driver — available on any completed ride with a driver (Apple 1.2) */}
        {isCompleted && ride.driver_user_id && (
          <Pressable
            onPress={() => {
              const driverUserId = ride.driver_user_id!;
              Alert.alert(
                tc('block.confirm_title', { defaultValue: '¿Bloquear conductor?' }),
                tc('block.confirm_msg', { defaultValue: 'No volverás a emparejarte con este conductor en el futuro.' }),
                [
                  { text: tc('cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
                  {
                    text: tc('block.block_action', { defaultValue: 'Bloquear' }),
                    style: 'destructive',
                    onPress: async () => {
                      try {
                        await blockService.blockUser(driverUserId);
                        Toast.show({ type: 'success', text1: tc('block.blocked_ok', { defaultValue: 'Conductor bloqueado' }) });
                      } catch (err) {
                        Toast.show({ type: 'error', text1: getErrorMessage(err) });
                      }
                    },
                  },
                ],
              );
            }}
            className="self-start justify-center px-4 mt-2"
            style={{ minHeight: 44 }}
            accessibilityRole="button"
            accessibilityLabel={tc('block.block_driver', { defaultValue: 'Bloquear conductor' })}
          >
            <Text variant="body" color="secondary" className="font-semibold">{tc('block.block_driver', { defaultValue: 'Bloquear conductor' })}</Text>
          </Pressable>
        )}
      </View>
    </Screen>
  );
}
