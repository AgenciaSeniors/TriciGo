import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Pressable, ActivityIndicator, Alert, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { Card } from '@tricigo/ui/Card';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber } from '@tricigo/theme';
import { rideService } from '@tricigo/api/services/ride';
import { disputeService, lostItemService, blockService, notificationService, rideReceiptErrorReason } from '@tricigo/api';
import { locationService } from '@tricigo/api/services/location';
import { chargedMixed, driverFare, driverFareRows, driverRideAmount, driverRideUnit, formatCUP, getErrorMessage, formatTimestamp, rideCharge } from '@tricigo/utils';
import type { RideWithDriver, RidePricingSnapshot, RideLocationEvent, RideDispute, LostItem } from '@tricigo/types';
import { RideMapView } from '@/components/RideMapView';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { TintedCard } from '@tricigo/ui/TintedCard';
import { tripHistoryStatus, isPaidTrip } from '@/utils/tripHistoryStatus';
import { SubsidyUnreadNotice } from '@/components/earnings/SubsidyUnreadNotice';
import { paymentMethodLabel } from '@/utils/paymentMethodLabel';
import { DriverPaymentLine } from '@/components/trip/DriverPaymentLine';
import { driverPaymentView } from '@/utils/driverPayment';

/** The promo or partner part of a ride's discount, as complete_ride_and_pay computes v_promo_disc. */
function promoDiscountOf(ride: RideWithDriver): number {
  return Math.max((ride.discount_amount_cup ?? 0) - (ride.shared_ride_discount_cup ?? 0), 0);
}

/** One page for each trip: another id in the same place never keeps what was read of the one before. */
export default function TripDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <TripDetail key={id} />;
}

function TripDetail() {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  // With large text an amount goes whole to the next line, and its name keeps room to be read.
  const rowRoom = (always = false) => (always || largeText ? { flexWrap: 'wrap' as const, columnGap: 8 } : undefined);
  const nameRoom = (label: string, always = false) => (always || largeText ? {
    flexGrow: 1, flexShrink: 1, flexBasis: label.includes(' ') ? '45%' as const : 'auto' as const,
    ...(largeText ? { minWidth: 90 * Math.min(fontScale, 2) } : null),
  } : null);
  const amountRoom = (always = false) => (always || largeText ? { flexShrink: 0, maxWidth: '100%' as const, marginLeft: 'auto' as const } : null);
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation('driver');
  const [sendingReceipt, setSendingReceipt] = useState(false);
  const receiptInFlight = useRef(false);

  const [ride, setRide] = useState<RideWithDriver | null>(null);
  const [pricing, setPricing] = useState<RidePricingSnapshot | null>(null);
  const [dispute, setDispute] = useState<RideDispute | null>(null);
  const [lostItem, setLostItem] = useState<LostItem | null>(null);
  // TG332-R1-01: the promo subsidy the server credited for this ride (CUP); null = could not be read.
  const [promoSubsidy, setPromoSubsidy] = useState<number | null>(0);
  const [readingSubsidy, setReadingSubsidy] = useState(false);
  const [routeCoords, setRouteCoords] = useState<{ latitude: number; longitude: number }[] | null>(null);
  const [loading, setLoading] = useState(true);
  // P34: the read got no answer. That is not a trip that does not exist.
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    async function load() {
      try {
        const [rideData, pricingData] = await Promise.all([
          rideService.getRideWithDriver(id),
          rideService.getPricingSnapshot(id),
        ]);
        // TG332-R1-01: complete_ride_and_pay pays a subsidy only on a paid ride with a promo or
        // partner discount (the part of discount_amount_cup that is not the shared-ride discount),
        // and that block can fail without failing the ride. So the amount comes only from the
        // ledger transaction it posts; a read error leaves it unknown, never assumed.
        let subsidy: number | null = 0;
        if (rideData && isPaidTrip(rideData) && promoDiscountOf(rideData) > 0) {
          try {
            subsidy = await rideService.getDriverPromoSubsidy(id);
          } catch (err) {
            console.warn('[trip] promo subsidy unavailable', { rideId: id, err });
            subsidy = null;
          }
        }
        if (!cancelled) {
          setRide(rideData);
          setLoadFailed(false);
          setPricing(pricingData);
          setPromoSubsidy(subsidy);

          // Fetch dispute if ride is disputed
          if (rideData && (rideData.status === 'disputed' || rideData.status === 'completed')) {
            try {
              const d = await disputeService.getDisputeByRide(id);
              if (!cancelled) setDispute(d);
            } catch { /* no dispute */ }
          }

          // Fetch lost item if the ride completed (a disputed ride did too)
          if (rideData && isPaidTrip(rideData)) {
            try {
              const li = await lostItemService.getLostItemByRide(id);
              if (!cancelled) setLostItem(li);
            } catch { /* no lost item */ }
          }

          // Fetch route location events for completed/canceled rides
          if (rideData && (rideData.status === 'completed' || rideData.status === 'canceled')) {
            try {
              const events = await locationService.getRideLocationEvents(id);
              if (!cancelled && events.length > 0) {
                setRouteCoords(
                  events.map((e: RideLocationEvent) => ({
                    latitude: e.latitude,
                    longitude: e.longitude,
                  })),
                );
              }
            } catch {
              // Silently fail — route data is optional
            }
          }
        }
      } catch (err) {
        console.error('Error loading trip detail:', err);
        // 22P02: the id of a broken link is not a uuid. Asking again gives the same answer.
        if (!cancelled) setLoadFailed((err as { code?: unknown } | null)?.code !== '22P02');
      } finally {
        if (!cancelled) {
          setLoading(false);
          setRetrying(false);
        }
      }
    }

    load();
    return () => { cancelled = true; };
  }, [id, attempt]);

  const loadAgain = useCallback(() => {
    setRetrying(true);
    setAttempt((n) => n + 1);
  }, []);
  // The trip that could not be read is asked for again when the screen, the app or the connection comes back.
  const missed = !ride && loadFailed && !retrying;
  useRefreshOnFocus(() => { if (missed) loadAgain(); });
  const online = useOnlineStatus();
  const wasOnline = useRef(online);
  // Also when it came back while the question waited to fail: it is asked once more then.
  const cameBack = useRef(false);
  useEffect(() => {
    if (online && !wasOnline.current) cameBack.current = true;
    wasOnline.current = online;
    if (!cameBack.current || !missed) return;
    cameBack.current = false;
    loadAgain();
  }, [online, missed, loadAgain]);

  async function retrySubsidy() {
    setReadingSubsidy(true);
    try {
      setPromoSubsidy(await rideService.getDriverPromoSubsidy(id));
    } catch { /* still not known: the notice stays */ }
    setReadingSubsidy(false);
  }

  async function handleEmailReceipt() {
    if (!ride || receiptInFlight.current) return;
    receiptInFlight.current = true;
    setSendingReceipt(true);
    try {
      await notificationService.sendRideReceipt(ride.id, 'driver', i18n.language);
      Toast.show({ type: 'success', text1: t('trip.email_receipt_sent') });
    } catch (err) {
      const reason = rideReceiptErrorReason(err);
      const message = reason === 'no_proven_email'
        ? t('trip.email_receipt_no_proven_email')
        : reason === 'rate_limited'
          ? t('trip.email_receipt_rate_limited')
          : t('trip.email_receipt_failed');
      Toast.show({ type: 'error', text1: message });
    } finally {
      receiptInFlight.current = false;
      setSendingReceipt(false);
    }
  }

  if (loading) {
    return (
      <Screen bg="lightPrimary" statusBarStyle="dark-content" padded>
        <View className="flex-1 items-center justify-center py-20">
          <ActivityIndicator size="large" color={colors.brand.orange} />
        </View>
      </Screen>
    );
  }

  // While it is asked for again, until everything is read, as the first time.
  if (!ride || retrying) {
    return (
      <Screen bg="cuban" padded>
        <View className="flex-1 pt-4">
          <ScreenHeader title={t('trip.trip_detail')} onBack={() => router.back()} />
          {loadFailed || retrying ? (
            <ErrorState
              icon="cloud-offline-outline"
              title={t('common:errors.ride_load_failed')}
              description={t('common:errors.ride_load_failed_desc')}
              onRetry={loadAgain}
              retrying={retrying}
            />
          ) : (
            <ErrorState icon="search-outline" title={t('trip.not_found')} description={t('trip.not_found_body')} />
          )}
        </View>
      </Screen>
    );
  }

  // TG332-R1-01: only a ride that was charged has a fare, a commission and money
  // the driver keeps. rideCharge decides by status (TG-123) and isPaidTrip adds
  // the completed_at that only complete_ride_and_pay sets; a canceled ride, or a
  // disputed or completed one without a final fare, was never charged.
  const charge = rideCharge(ride);
  const paid = charge.kind === 'charged' && isPaidTrip(ride);
  const fare = paid ? (ride.final_fare_cup ?? 0) : charge.cup;
  // A disputed ride was completed and paid, and is under review: its own pill,
  // not the red "Cancelado" one.
  const rowStatus = tripHistoryStatus(ride.status);
  // The box is the same in both themes, so its ink is inline: as a class, the ink of <Text> won (TG-100).
  const statusPill = {
    completed: { bg: 'bg-green-100', ink: colors.success.dark, label: t('trips_history.completed') },
    disputed: { bg: 'bg-amber-100', ink: colors.warning.dark, label: t('trips_history.disputed', { defaultValue: 'En disputa' }) },
    canceled: { bg: 'bg-red-100', ink: colors.error.dark, label: t('trips_history.canceled') },
  }[rowStatus];
  // TG-332, TG-36: the lines, the amounts and what the driver keeps come from driverFare, the same
  // as the PDF, the e-mail and the end of the trip. The commission is only the one a 'final'
  // snapshot confirms (an 'estimate' one was never charged), and the subsidy only the one the
  // server posted: without them the card leaves out the deduction and what the driver keeps.
  const money = {
    commissionCup: pricing?.snapshot_type === 'final' ? pricing.commission_amount : null,
    commissionRate: pricing?.commission_rate ?? null,
    subsidyCup: promoSubsidy,
  };
  const income = driverFare({ ...ride, final_fare_cup: fare }, money);
  // TG-109: the three figures of the offer, the trip and the close lead the card; the lines under
  // them say how they add up. Not for a ride nobody paid nor a method the figures do not cover (a
  // card ride): the card then leads with the fare.
  const hasFigures = paid && driverPaymentView(ride, null, money) != null;
  // One list drives the visible lines and the card's screen-reader label (TG332-R1-02):
  // Card groups its children (accessible), so the label has to carry every line.
  // TG-102: a ride has one currency, the one the passenger paid with.
  const unit = driverRideUnit(ride);
  const lines = (paid ? driverFareRows(income, unit) : []).map((row) => ({
    key: row.word,
    label: t(`trip.${row.word}`, row.vars),
    value: row.word.startsWith('platform_commission') && unit === 'CUP'
      ? `${row.amount} ${t('trip.tc_equivalent', { tc: income.commissionCup, defaultValue: '(= {{tc}} TriciCoin)' })}`
      : row.amount,
  }));
  const totalAt = paid ? lines.findIndex((line) => line.key === 'total_fare') : 0;
  const distanceKm = ((ride.actual_distance_m ?? ride.estimated_distance_m ?? 0) / 1000).toFixed(1);
  const durationMin = Math.round((ride.actual_duration_s ?? ride.estimated_duration_s ?? 0) / 60);
  const rows = [
    ...lines.slice(0, totalAt),
    { key: 'distance', label: t('trip.distance_time'), value: t('trip.distance_time_value', { km: distanceKm, min: durationMin }) },
    ...((ride.surge_multiplier ?? 1) > 1
      ? [{ key: 'surge', label: t('trip.surge', { defaultValue: 'Mal tiempo' }), value: `${(ride.surge_multiplier ?? 1).toFixed(1)}x` }]
      : []),
  ];
  const moneyRows = lines.slice(totalAt);
  const heading = paid
    ? driverRideAmount(ride, fare)
    : charge.kind === 'not_charged'
      ? t('common:ride_charge.not_charged')
      : driverRideAmount(ride, charge.cup);
  const headingNote = paid || charge.kind === 'not_charged'
    ? null
    : charge.kind === 'cancellation_fee'
      ? t('common:ride_charge.cancellation_fee')
      : t('common:ride_charge.estimated');
  const keepRow = paid && income.keepsCup != null ? { label: t('trip.you_keep'), value: driverRideAmount(ride, income.keepsCup) } : null;
  const mixed = paid ? chargedMixed(ride) : null;
  const mixedNote = mixed && t('rider:ride.paid_mixed', { wallet: formatCUP(mixed.walletCup), cash: formatCUP(mixed.cashCup) });
  // The three figures have their own label (DriverPaymentLine), read before this one.
  const fareCardLabel = [
    ...(hasFigures ? [] : [paid ? t('a11y.fare_amount', { ns: 'common', amount: heading }) : [headingNote, heading].filter(Boolean).join(': ')]),
    ...[...rows, ...moneyRows, ...(keepRow ? [keepRow] : [])].map((r) => `${r.label}: ${r.value}`),
    ...(mixedNote ? [mixedNote] : []),
  ].join(', ');
  const paymentLabel = paymentMethodLabel(t, ride.payment_method);
  // The card is white in every theme, so its text cannot follow the theme.
  const ink = { color: midnightEmber.screen.text.primary };
  const softInk = { color: midnightEmber.screen.text.secondary };

  return (
    <Screen scroll bg="lightPrimary" statusBarStyle="dark-content" padded>
      <View className="pt-4 pb-8">
        {/* Header */}
        <Pressable onPress={() => router.back()} className="mb-4" accessibilityRole="button" accessibilityLabel={t('common:back')}>
          <Text variant="body" color="accent">← {t('common:back', { defaultValue: 'Volver' })}</Text>
        </Pressable>

        <View className="flex-row items-center justify-between mb-4" style={{ flexWrap: 'wrap', columnGap: 12, rowGap: 8 }}>
          <Text variant="h3" color="primary" style={{ flexGrow: 1, flexShrink: 1, flexBasis: '55%', maxWidth: '100%' }}>{t('trip.trip_detail', { defaultValue: 'Detalle del viaje' })}</Text>
          <View className={`px-3 py-1 rounded-full ${statusPill.bg}`} style={{ flexShrink: 0, maxWidth: '100%' }}>
            <Text variant="caption" style={{ color: statusPill.ink }}>
              {statusPill.label}
            </Text>
          </View>
        </View>

        {/* Map */}
        <RideMapView
          pickupLocation={ride.pickup_location}
          dropoffLocation={ride.dropoff_location}
          routeCoordinates={routeCoords}
          height={180}
        />
        <View className="h-4" />

        {/* Route. The marks are the map's: a black disc with a hole, and orange for the destination. */}
        <Card theme="light" variant="filled" padding="md" className="bg-white mb-4">
          <View className="flex-row items-start mb-3" accessible={true} accessibilityLabel={t('a11y.pickup_address', { ns: 'common', address: ride.pickup_address })}>
            <View className="w-3 h-3 rounded-full border-4 border-neutral-950 mt-1 mr-3" />
            <View className="flex-1">
              <Text variant="caption" color="secondary">{t('trip.pickup_address')}</Text>
              <Text variant="bodySmall" color="primary">{ride.pickup_address}</Text>
            </View>
          </View>
          <View className="flex-row items-start" accessible={true} accessibilityLabel={t('a11y.dropoff_address', { ns: 'common', address: ride.dropoff_address })}>
            <View className="w-3 h-3 rounded-full bg-primary-500 mt-1 mr-3" />
            <View className="flex-1">
              <Text variant="caption" color="secondary">{t('trip.dropoff_address')}</Text>
              <Text variant="bodySmall" color="primary">{ride.dropoff_address}</Text>
            </View>
          </View>
        </Card>

        {/* Fare + Commission */}
        <Card theme="light" variant="filled" padding="lg" className="bg-white mb-4">
          {hasFigures && (
            <DriverPaymentLine ride={ride} money={money} lead="auto" tone="light" past part="figures" testID="trip-detail-payment" />
          )}
          <View accessible={true} accessibilityLabel={fareCardLabel}>
          {!hasFigures && (
            <>
              <Text variant="h2" className="text-center mb-1" style={ink}>{heading}</Text>
              {headingNote && (
                <Text variant="caption" className="text-center" style={softInk}>{headingNote}</Text>
              )}
              <View className="h-3" />
            </>
          )}

          {/* TG-332: every line is an amount the ride has, and they add up: trip fare + wait =
              total; total - commission + tip + subsidy = what the driver keeps. Recomputing
              base + km x rate + min x rate from the stored rates never added up to the price
              agreed at request time (strict pricing parity). Distance and time are information. */}
          {rows.map((r) => (
            <View key={r.key} className="flex-row justify-between mb-1" style={rowRoom()}>
              <Text variant="bodySmall" className="shrink" style={{ ...softInk, ...nameRoom(r.label) }}>{r.label}</Text>
              <Text variant="bodySmall" className="shrink text-right" style={{ ...ink, ...amountRoom() }}>{r.value}</Text>
            </View>
          ))}

          {paid && (
            <>
              <View className="h-px bg-[#E2E8F0] my-2" />
              {moneyRows.map((r) => {
                // TG-109: what is added (the tip, the subsidy) never breaks in two: with large text its
                // name takes a second line, or the whole amount goes below. The commission carries its
                // TriciCoin equivalent, too long for that, so it still wraps.
                const isPlus = r.value.startsWith('+');
                return (
                  <View key={r.key} className="flex-row justify-between mb-2" style={rowRoom(isPlus)}>
                    <Text
                      variant="bodySmall"
                      className="shrink"
                      style={{ ...softInk, ...nameRoom(r.label, isPlus) }}
                    >
                      {r.label}
                    </Text>
                    <Text
                      variant="bodySmall"
                      className="shrink text-right"
                      style={{ ...ink, ...amountRoom(isPlus) }}
                    >
                      {r.value}
                    </Text>
                  </View>
                );
              })}
              {keepRow && (
                <>
                  <View className="h-px bg-[#E2E8F0] my-2" />
                  <View className="flex-row justify-between mb-2" style={rowRoom()}>
                    <Text variant="body" className="shrink font-semibold" style={{ ...ink, ...nameRoom(keepRow.label) }}>{keepRow.label}</Text>
                    <Text variant="body" className="shrink text-right font-semibold" style={{ ...ink, ...amountRoom() }}>{keepRow.value}</Text>
                  </View>
                  <Text variant="caption" className="mt-1" style={softInk}>
                    {/* La comisión de un viaje cobrado se descuenta del saldo TriciCoin del conductor. */}
                    {t('trip.commission_deducted', { defaultValue: 'La comisión se descuenta de tu saldo TriciCoin (1 CUP = 1 TriciCoin)' })}
                  </Text>
                </>
              )}
              {mixedNote && <Text variant="caption" className="mt-1" style={softInk}>{mixedNote}</Text>}
            </>
          )}
          </View>
        </Card>

        {/* Outside the card, which a screen reader hears as one: its button would not be reachable. */}
        {paid && promoSubsidy === null && (
          <View className="mb-4">
            <SubsidyUnreadNotice retrying={readingSubsidy} onRetry={retrySubsidy} />
          </View>
        )}

        {isPaidTrip(ride) && (
          <Button
            title={sendingReceipt ? t('trip.email_receipt_sending') : t('trip.email_receipt')}
            variant="outline"
            size="lg"
            fullWidth
            onPress={handleEmailReceipt}
            loading={sendingReceipt}
            disabled={sendingReceipt}
            className="mb-3"
          />
        )}

        {/* Trip stats */}
        {(ride.actual_distance_m != null || ride.estimated_distance_m > 0) && (
          <Card theme="light" variant="filled" padding="md" className="bg-white mb-4">
            <View className="flex-row gap-6">
              <View accessible={true} accessibilityLabel={t('a11y.stat_distance', { ns: 'common', value: `${((ride.actual_distance_m ?? ride.estimated_distance_m) / 1000).toFixed(1)} km` })}>
                <Text variant="caption" color="secondary">{t('trip.distance')}</Text>
                <Text variant="body" color="primary" className="font-semibold">
                  {((ride.actual_distance_m ?? ride.estimated_distance_m) / 1000).toFixed(1)} km
                </Text>
              </View>
              <View accessible={true} accessibilityLabel={t('a11y.stat_duration', { ns: 'common', value: `${Math.round((ride.actual_duration_s ?? ride.estimated_duration_s) / 60)} min` })}>
                <Text variant="caption" color="secondary">{t('trip.duration')}</Text>
                <Text variant="body" color="primary" className="font-semibold">
                  {Math.round((ride.actual_duration_s ?? ride.estimated_duration_s) / 60)} min
                </Text>
              </View>
              <View accessible={true} accessibilityLabel={t('a11y.stat_payment', { ns: 'common', value: paymentLabel })}>
                <Text variant="caption" color="secondary">{t('trip.payment')}</Text>
                <Text variant="body" color="primary" className="font-semibold">
                  {paymentLabel}
                </Text>
              </View>
            </View>
          </Card>
        )}

        {/* Dispute banner */}
        {dispute && !dispute.respondent_replied_at && dispute.status === 'open' && (
          <Pressable
            onPress={() => router.push(`/trip/dispute-respond/${dispute.id}`)}
            className="mb-4"
            accessibilityRole="button"
            accessibilityHint={t('a11y.dispute_action', { ns: 'common' })}
          >
            <TintedCard className="bg-orange-50 border border-orange-200 shadow-sm">
              <Text variant="body" color="primary" className="font-semibold mb-1">
                ⚠️ {t('dispute.incoming')}
              </Text>
              <Text variant="caption" color="primary" className="opacity-60 mb-2">
                {t('dispute.opened_by_rider')} · {dispute.reason}
              </Text>
              <Text variant="bodySmall" color="accent" className="font-semibold">
                {t('dispute.respond')} →
              </Text>
            </TintedCard>
          </Pressable>
        )}

        {/* Dispute status (already responded) */}
        {dispute && dispute.respondent_replied_at && (
          <Card theme="light" variant="filled" padding="md" className="bg-white mb-4 border border-[#E2E8F0]">
            <Text variant="label" color="primary" className="mb-1">
              {t('dispute.status_' + dispute.status)}
            </Text>
            <Text variant="caption" color="secondary">
              {dispute.reason} · {t('dispute.responded')}
            </Text>
          </Card>
        )}

        {/* Lost item banner (needs response) */}
        {lostItem && lostItem.driver_found === null && (
          <Pressable
            onPress={() => router.push(`/trip/lost-item/${lostItem.ride_id}`)}
            className="mb-4"
            accessibilityRole="button"
            accessibilityHint={t('a11y.lost_item_action', { ns: 'common' })}
          >
            <TintedCard className="bg-amber-50 border border-amber-200 shadow-sm">
              <Text variant="body" color="primary" className="font-semibold mb-1">
                📦 {t('lost_found.rider_reported')}
              </Text>
              <Text variant="caption" color="primary" className="opacity-60 mb-2">
                {lostItem.description.slice(0, 80)}{lostItem.description.length > 80 ? '…' : ''}
              </Text>
              <Text variant="bodySmall" color="accent" className="font-semibold">
                {t('lost_found.respond')} →
              </Text>
            </TintedCard>
          </Pressable>
        )}

        {/* Lost item status (already responded) */}
        {lostItem && lostItem.driver_found !== null && (
          <Pressable
            onPress={() => router.push(`/trip/lost-item/${lostItem.ride_id}`)}
            className="mb-4"
            accessibilityRole="button"
            accessibilityLabel={t(`lost_found.status_${lostItem.status}`)}
          >
            <Card theme="light" variant="filled" padding="md" className="bg-white border border-[#E2E8F0]">
              <Text variant="label" color="primary" className="mb-1">
                📦 {t(`lost_found.status_${lostItem.status}`)}
              </Text>
              <Text variant="caption" color="secondary">
                {lostItem.description.slice(0, 60)}{lostItem.description.length > 60 ? '…' : ''}
              </Text>
            </Card>
          </Pressable>
        )}

        {/* Block rider — available on any past ride with a passenger (Apple 1.2) */}
        {ride.customer_id && (
          <Pressable
            onPress={() => {
              const customerId = ride.customer_id;
              Alert.alert(
                t('block.confirm_title_rider', { defaultValue: '¿Bloquear pasajero?' }),
                t('block.confirm_msg_rider', { defaultValue: 'No volverás a emparejarte con este pasajero en el futuro.' }),
                [
                  { text: t('cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
                  {
                    text: t('block.block_action', { defaultValue: 'Bloquear' }),
                    style: 'destructive',
                    onPress: async () => {
                      try {
                        await blockService.blockUser(customerId);
                        Toast.show({ type: 'success', text1: t('block.blocked_ok_rider', { defaultValue: 'Pasajero bloqueado' }) });
                      } catch (err) {
                        Toast.show({ type: 'error', text1: getErrorMessage(err) });
                      }
                    },
                  },
                ],
              );
            }}
            className="flex-row items-center bg-white border border-red-200 rounded-xl px-4 py-3.5 mb-4"
            accessibilityRole="button"
            accessibilityLabel={t('block.block_rider', { defaultValue: 'Bloquear pasajero' })}
          >
            <Ionicons name="ban-outline" size={22} color={colors.brand.orange} />
            <Text variant="body" color="primary" className="font-semibold ml-3 flex-1">
              {t('block.block_rider', { defaultValue: 'Bloquear pasajero' })}
            </Text>
          </Pressable>
        )}

        {/* Timestamps */}
        <Card theme="light" variant="filled" padding="md" className="bg-white">
          <View className="flex-row justify-between mb-1">
            <Text variant="caption" color="secondary">{t('trip.created')}</Text>
            <Text variant="caption" color="primary">{formatTimestamp(ride.created_at, 'absolute')}</Text>
          </View>
          {ride.accepted_at && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="secondary">{t('trip.accepted')}</Text>
              <Text variant="caption" color="primary">{formatTimestamp(ride.accepted_at, 'absolute')}</Text>
            </View>
          )}
          {ride.completed_at && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="secondary">{t('trip.completed_at')}</Text>
              <Text variant="caption" color="primary">{formatTimestamp(ride.completed_at, 'absolute')}</Text>
            </View>
          )}
          {ride.canceled_at && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="secondary">{t('trip.canceled_at')}</Text>
              <Text variant="caption" color="primary">{formatTimestamp(ride.canceled_at, 'absolute')}</Text>
            </View>
          )}
        </Card>
      </View>
    </Screen>
  );
}
