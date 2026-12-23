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
import { useTranslation } from '@tricigo/i18n';
import { rideService } from '@tricigo/api/services/ride';
import { disputeService, lostItemService, deliveryService, blockService } from '@tricigo/api';
import type { DeliveryDetails } from '@tricigo/api';
import { locationService } from '@tricigo/api/services/location';
import { useFeatureFlag } from '@tricigo/api/hooks/useFeatureFlag';
import { useRideReviewCheck } from '@tricigo/api/hooks/useRideReviewCheck';
import { useRideSplitRows } from '@tricigo/api/hooks/useRideSplitRows';
import { isUsableUsdCupRate, formatTRC, formatCUP, formatUSD, cupToUsd,  triggerHaptic, logger, formatTimestamp, buildShareUrl, riderChargedTotal, rideAmountFormatter, getErrorMessage, settledSplitFare, formatPhoneForDisplay } from '@tricigo/utils';
import { shareRideLink } from '@/lib/sharedTrip';
import { useShownAddress } from '@/lib/useShownAddress';
import { rideShareDeps } from '@/lib/rideShareDeps';
import { Ionicons } from '@expo/vector-icons';
import type { RideWithDriver, RidePricingSnapshot, RideLocationEvent, RideDispute, LostItem } from '@tricigo/types';
import { RideMapView } from '@/components/RideMapView';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { StatusBadge } from '@tricigo/ui/StatusBadge';
import { RouteSummary } from '@tricigo/ui/RouteSummary';
import { useRideStops } from '@/hooks/useRideStops';
import { useConnectivity } from '@/hooks/useConnectivity';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { DeliveryProofCard } from '@/components/DeliveryProofCard';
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

export default function RideDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation('rider');
  const { t: tc } = useTranslation('common');
  const { shownAddress } = useShownAddress();
  const { isTablet } = useResponsive();
  const { userId } = useAuth();
  // R6-08: the ride detail listed only pickup → dropoff, without its stops.
  const stops = useRideStops(id, (n) => t('ride.stop_n', { n, defaultValue: 'Parada {{n}}' }));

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
  const { rows: splitRows } = useRideSplitRows(ride?.is_split && userId === ride.customer_id ? ride.id : undefined);
  const [pricing, setPricing] = useState<RidePricingSnapshot | null>(null);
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
  const [routeCoords, setRouteCoords] = useState<{ latitude: number; longitude: number }[] | null>(null);
  const [loading, setLoading] = useState(true);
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

    async function load() {
      try {
        const [rideData, pricingData] = await Promise.all([
          rideService.getRideWithDriver(id),
          rideService.getPricingSnapshot(id),
        ]);
        if (!cancelled) {
          setRide(rideData);
          setPricing(pricingData);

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

          // Fetch route location events for completed rides
          if (rideData && (rideData.status === 'completed' || rideData.status === 'canceled')) {
            try {
              const events = await locationService.getRideLocationEvents(id);
              // TG-82: the trip part of the trail, framed by the pickup and
              // dropoff pins, with only drawable points.
              if (!cancelled) {
                setRouteCoords(buildRideDetailRoute(
                  rideData.pickup_location,
                  rideData.dropoff_location,
                  events as RideLocationEvent[],
                ));
              }
            } catch {
              // Silently fail — route data is optional
            }
          }
        }
      } catch (err) {
        logger.error('Error loading ride detail', { error: String(err) });
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
      // An answer for the ride this screen no longer shows never lands.
      readSeq.current++;
      proof.current = null;
    };
  }, [id, readLostItem, readDelivery]);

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
  const readAgain = useCallback(() => {
    const proof = deliveryRead.current;
    if (completedShipment && proof?.id === id && proof.state === 'failed') void readDelivery(id);
    checkReviewAgain();
    if (id && rideStatus === 'completed' && lostReadDone) void readLostItem(id, 'refresh');
    if (driverMissing) refreshRide();
  }, [checkReviewAgain, id, completedShipment, readDelivery, driverMissing, rideStatus, lostReadDone, readLostItem, refreshRide]);
  useRefreshOnFocus(readAgain);
  const { isConnected } = useConnectivity();
  const wasConnected = useRef(isConnected);
  useEffect(() => {
    if (isConnected && !wasConnected.current) readAgain();
    wasConnected.current = isConnected;
  }, [isConnected, readAgain]);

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

  if (!ride) {
    return (
      <Screen bg="cuban" padded>
        <View className="pt-4">
          <ScreenHeader title="" onBack={() => router.back()} />
          <Text variant="body" color="tertiary">{t('ride.not_found')}</Text>
        </View>
      </Screen>
    );
  }

  // BUG-fare-display-parity: "Total cobrado" debe incluir el tip post-add_tip.
  // El wallet del rider fue debitado por `final_fare_cup + tip_amount` pero
  // antes la UI mostraba solo `final_fare_cup` → discrepancia visible.
  const fareCup = riderChargedTotal(ride);
  const splitFare = settledSplitFare(ride, splitRows ?? []);
  // TG-102 R1-02: the app's rule, as the booking, the active ride and the completion: a ride paid
  // with TriciCoin shows its amounts in TriciCoin, any other (cash, mixed, corporate, split) in CUP.
  // The number is always the CUP field (1 TriciCoin = 1 CUP): legacy rides (before 00379) hold USD
  // cents in final_fare_trc, so formatTRC(final_fare_trc) printed "466 TriciCoin" for 4,568 CUP.
  const fmtAmount = rideAmountFormatter(ride);
  const isCompleted = ride.status === 'completed';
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
          rightAction={
            <StatusBadge
              label={isWaitingForItsTime(ride) ? t('ride.scheduled_for', { defaultValue: 'Programado' }) : STATUS_LABEL[ride.status] ?? ride.status}
              variant={isCompleted ? 'success' : isWaitingForItsTime(ride) || ride.status === 'disputed' ? 'warning' : 'error'}
            />
          }
        />

        {guest.isGuest && <Text color="secondary">
          {t('guest_ride.guest_ride')}{guest.name ? ' ' + guest.name : ''}
        </Text>}
        <Text variant="bodySmall" color="secondary" className="mb-3">{formatTimestamp(ride.created_at, 'absolute')}</Text>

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
                  className="bg-primary-50 rounded-lg py-4 mb-3 items-center"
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
                  <Text variant="caption" color="secondary" className="mt-1">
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
              <View className="flex-row justify-between mt-3 pt-3 border-t border-neutral-200">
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

          {/* A2 (2026-06-04): desglose reconciliable. Antes mostraba
              base + per_km×distancia + per_min×tiempo, que NO suma el total
              (la tarifa usa una duración neutra oculta — BUG-221 — y los
              completados usan paridad estricta, no recálculo por distancia
              real). Ahora: "Tarifa del viaje" (subtotal pre-descuento) →
              descuento/espera/propina → total, que SÍ cuadra. Distancia y
              duración se muestran en "Estadísticas" abajo. */}
          <View className="flex-row justify-between mb-2">
            <Text variant="bodySmall" color="secondary">{t('ride.trip_fare', { defaultValue: 'Tarifa del viaje' })}</Text>
            <Text variant="bodySmall">{fmtAmount(pricing?.subtotal ?? ride.estimated_fare_cup)}</Text>
          </View>

          {ride.discount_amount_cup > 0 && (
            <View className="flex-row justify-between mb-2">
              <Text variant="bodySmall" className="text-green-600">{t('ride.discount')}</Text>
              <Text variant="bodySmall" className="text-green-600">-{fmtAmount(ride.discount_amount_cup)}</Text>
            </View>
          )}

          {/* A2: espera y propina como líneas explícitas para que el desglose
              reconcilie con el Total (subtotal − descuento + espera + propina). */}
          {(ride.wait_time_charge_cup ?? 0) > 0 && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="secondary">{t('ride.wait_charge', { defaultValue: 'Cargo por espera' })}</Text>
              <Text variant="caption">+{fmtAmount(ride.wait_time_charge_cup ?? 0)}</Text>
            </View>
          )}
          {(ride.tip_amount ?? 0) > 0 && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="secondary">{t('ride.tip', { defaultValue: 'Propina' })}</Text>
              <Text variant="caption">+{fmtAmount(ride.tip_amount ?? 0)}</Text>
            </View>
          )}

          <View className="h-px bg-neutral-200 my-2" />
          <View className="flex-row justify-between items-end">
            {/* R1-04: the label gives way so the total keeps its line. */}
            <Text variant="h4" style={{ flexShrink: 1, marginRight: 8 }}>
              {splitFare ? t('ride.split_your_share')
                : ride.final_fare_cup == null ? t('ride.estimated_fare')
                : ride.is_split ? t('ride.split_ride_total') : t('ride.final_fare')}
            </Text>
            <View className="items-end" style={{ flexShrink: 0, maxWidth: '65%' }}>
              {/* R1-04: one line; on a narrow phone or with large text it shrinks to fit
                  instead of breaking the value from its unit. */}
              <Text variant="h3" color="accent" testID="ride-detail-total" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                {/* TG-102: the total in the unit of its breakdown (fmtAmount), from the CUP field. */}
                {ride.is_split ? formatCUP(splitFare?.requesterTrc ?? fareCup) : fmtAmount(fareCup)}
              </Text>
              {(splitFare || isUsableUsdCupRate(ride.exchange_rate_usd_cup)) && <Text variant="caption" color="secondary">
                {/* BUG-fare-trc-usd: usar cupToUsd(CUP, rate). `fareTrc` viene de
                    `riderChargedTotalTrc(ride)` que retorna `final_fare_trc + tip`,
                    en USD-cents en los viajes legados (antes de 00379) \u2014 pasarlo a trcToUsd da ~5.5\u00d7 chico. */}
                {splitFare ? <>{t('ride.split_ride_total')} {formatCUP(fareCup)}</>
                  : isUsableUsdCupRate(ride.exchange_rate_usd_cup) && <>≈ {formatUSD(cupToUsd(fareCup, ride.exchange_rate_usd_cup))}</>}
              </Text>}
            </View>
          </View>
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
              <View accessible={true} accessibilityLabel={t('a11y.stat_payment', { ns: 'common', value: ride.payment_method === 'cash' ? t('payment.cash') : t('payment.tricicoin') })}>
                <Text variant="caption" color="secondary">{t('ride.payment_method')}</Text>
                <Text variant="body" className="font-semibold">
                  {ride.payment_method === 'cash' ? t('payment.cash') : t('payment.tricicoin')}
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
        </Card>

        {isCompleted && review.state === 'failed' && (
          <Card variant="elevated" padding="lg" className="mb-4">
            <Text variant="bodySmall" color="secondary" className="mb-3">{t('ride.review_check_failed')}</Text>
            <Button title={tc('retry')} variant="outline" size="sm" onPress={checkReviewAgain} loading={review.checking} />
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
            <Text variant="label" className="mb-1">{t('dispute.your_dispute')}</Text>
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
          <Card variant="elevated" padding="lg" className="mb-4 !bg-neutral-50 dark:!bg-neutral-800">
            <View className="gap-3">
              {!dispute && (
                <Pressable
                  onPress={() => disputesEnabled
                    ? router.push(`/ride/dispute/${id}`)
                    : router.push({ pathname: '/profile/help', params: { newTicket: 'ride_issue', rideId: ride.id } })}
                  className="flex-row items-center bg-white dark:bg-neutral-800 border border-orange-200 dark:border-orange-800 rounded-xl px-4 py-3.5"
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
                  className="flex-row items-center bg-white dark:bg-neutral-800 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3.5"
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
