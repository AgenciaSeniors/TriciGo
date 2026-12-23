import React, { useEffect, useRef, useState } from 'react';
import { View, Pressable, ActivityIndicator, Alert } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { Card } from '@tricigo/ui/Card';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import { rideService } from '@tricigo/api/services/ride';
import { disputeService, lostItemService, blockService, notificationService, rideReceiptErrorReason } from '@tricigo/api';
import { locationService } from '@tricigo/api/services/location';
import { formatCUP, getErrorMessage, formatTimestamp, rideCharge, hasCoveredDiscount } from '@tricigo/utils';
import type { RideWithDriver, RidePricingSnapshot, RideLocationEvent, RideDispute, LostItem } from '@tricigo/types';
import { RideMapView } from '@/components/RideMapView';
import { TintedCard } from '@tricigo/ui/TintedCard';
import { tripHistoryStatus, isPaidTrip } from '@/utils/tripHistoryStatus';
import { DriverPaymentLine } from '@/components/trip/DriverPaymentLine';
import { driverPaymentView } from '@/utils/driverPayment';

export default function TripDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation('driver');
  const [sendingReceipt, setSendingReceipt] = useState(false);
  const receiptInFlight = useRef(false);

  const [ride, setRide] = useState<RideWithDriver | null>(null);
  const [pricing, setPricing] = useState<RidePricingSnapshot | null>(null);
  const [dispute, setDispute] = useState<RideDispute | null>(null);
  const [lostItem, setLostItem] = useState<LostItem | null>(null);
  // TG332-R1-01: the promo subsidy the server credited for this ride (CUP); null = could not be read.
  const [promoSubsidy, setPromoSubsidy] = useState<number | null>(0);
  const [routeCoords, setRouteCoords] = useState<{ latitude: number; longitude: number }[] | null>(null);
  const [loading, setLoading] = useState(true);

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
        if (rideData && isPaidTrip(rideData) && hasCoveredDiscount(rideData)) {
          try {
            subsidy = await rideService.getDriverPromoSubsidy(id);
          } catch (err) {
            console.warn('[trip] promo subsidy unavailable', { rideId: id, err });
            subsidy = null;
          }
        }
        if (!cancelled) {
          setRide(rideData);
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
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [id]);

  async function handleEmailReceipt() {
    if (!ride || receiptInFlight.current) return;
    receiptInFlight.current = true;
    setSendingReceipt(true);
    try {
      await notificationService.sendRideReceipt(ride.id, 'driver');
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

  if (!ride) {
    return (
      <Screen bg="lightPrimary" statusBarStyle="dark-content" padded>
        <View className="pt-4">
          <Pressable onPress={() => router.back()} className="mb-4" accessibilityRole="button" accessibilityLabel={t('common:back')}>
            <Text variant="body" color="accent">← {t('common:back', { defaultValue: 'Volver' })}</Text>
          </Pressable>
          <Text variant="body" color="primary" className="opacity-50">{t('trip.not_found')}</Text>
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
  const statusPill = {
    completed: { bg: 'bg-green-100', text: 'text-green-700', label: t('trips_history.completed') },
    disputed: { bg: 'bg-amber-100', text: 'text-amber-800', label: t('trips_history.disputed', { defaultValue: 'En disputa' }) },
    canceled: { bg: 'bg-red-100', text: 'text-red-700', label: t('trips_history.canceled') },
  }[rowStatus];
  // BUG-fare-display-parity: prefer snapshot `commission_amount` directo,
  // fallback a recalc con rate snapshoteada o live. Antes recalculaba
  // siempre `fare * rate`, causando drift de centavos cuando el snapshot
  // tenía el monto exacto en CUP enteros.
  const commissionRate = pricing?.commission_rate ?? 0.15;
  // TG332-R1-01: the commission is shown as deducted only when a 'final' snapshot
  // confirms it (CLAUDE.md, TG-123). An 'estimate' snapshot's commission was never
  // charged, and computing one from the rate would present a guess as definitive,
  // so without a final snapshot the card keeps the charged fare and leaves out the
  // commission, the deduction line and what the driver keeps.
  const commissionConfirmed = paid && pricing?.snapshot_type === 'final' && pricing.commission_amount != null;
  // TG332-R1-01: the promo subsidy is part of what the driver keeps, and only when the server
  // posted it (getDriverPromoSubsidy). If it could not be read, no total is shown as definitive.
  const subsidyAmount = paid ? (promoSubsidy ?? 0) : 0;
  const subsidyKnown = !paid || promoSubsidy !== null;
  // TG-109: the three figures of the close ("Cobras en efectivo", "Comisión", "Te quedan") lead the
  // card, and the lines under them say how they add up. Both read this one view, so the commission
  // and what stays can never say two amounts. Null for a ride that was never charged and for a
  // method the figures do not cover (a card ride): the card then leads with the fare.
  const paymentRide = {
    ...ride,
    commission_amount: commissionConfirmed ? pricing?.commission_amount : null,
    discount_cover_cup: promoSubsidy,
  };
  const paymentView = paid ? driverPaymentView(paymentRide, commissionRate) : null;
  const commissionAmount = commissionConfirmed
    ? (paymentView?.commissionCup ?? pricing?.commission_amount ?? 0)
    : 0;
  // Tip: 100% para el driver, suma al neto. Antes "Ganancia neta" omitía
  // el tip aunque se renderizaba como banner separado más abajo.
  const tipAmount = ride.tip_amount ?? 0;
  const netEarnings = paymentView?.netCup ?? (fare - commissionAmount + tipAmount + subsidyAmount);
  // TG-332: final_fare_cup = agreed price (snapshot) - discount + waiting charge
  // (complete_ride_and_pay), so the trip-fare line is the fare without the wait.
  const waitCharge = Math.max(0, Math.min(ride.wait_time_charge_cup ?? 0, fare));
  const tripFare = fare - waitCharge;
  const distanceKm = ((ride.actual_distance_m ?? ride.estimated_distance_m ?? 0) / 1000).toFixed(1);
  const durationMin = Math.round((ride.actual_duration_s ?? ride.estimated_duration_s ?? 0) / 60);
  // One list drives the visible lines and the card's screen-reader label (TG332-R1-02):
  // Card groups its children (accessible), so the label has to carry every line.
  type FareRow = { key: string; label: string; value: string; tone: 'main' | 'muted' | 'warn' | 'minus' | 'plus' | 'total' };
  const rows: FareRow[] = [];
  if (paid) {
    rows.push({ key: 'trip_fare', label: t('trip.trip_fare'), value: formatCUP(tripFare), tone: 'main' });
    if (waitCharge > 0) rows.push({ key: 'wait', label: t('trip.wait_charge'), value: `+${formatCUP(waitCharge)}`, tone: 'main' });
  }
  rows.push({ key: 'distance', label: t('trip.distance_time'), value: t('trip.distance_time_value', { km: distanceKm, min: durationMin }), tone: 'muted' });
  if ((ride.surge_multiplier ?? 1) > 1) {
    rows.push({ key: 'surge', label: t('trip.surge', { defaultValue: 'Mal tiempo' }), value: `${(ride.surge_multiplier ?? 1).toFixed(1)}x`, tone: 'warn' });
  }
  const moneyRows: FareRow[] = [];
  if (paid) {
    moneyRows.push({ key: 'total', label: t('trip.total_fare', { defaultValue: 'Tarifa total' }), value: formatCUP(fare), tone: 'main' });
    if (commissionConfirmed) moneyRows.push({
      key: 'commission',
      label: t('trip.platform_commission_pct', { pct: Math.round(commissionRate * 100) }),
      value: `-${formatCUP(commissionAmount)} ${t('trip.tc_equivalent', { tc: commissionAmount, defaultValue: '(= {{tc}} TriciCoin)' })}`,
      tone: 'minus',
    });
    if (tipAmount > 0) moneyRows.push({ key: 'tip', label: t('trip.tip', { defaultValue: 'Propina' }), value: `+${formatCUP(tipAmount)}`, tone: 'plus' });
    if (subsidyAmount > 0) moneyRows.push({ key: 'subsidy', label: t('earnings.breakdown_discount_cover'), value: `+${formatCUP(subsidyAmount)}`, tone: 'plus' });
  }
  const heading = paid
    ? formatCUP(fare)
    : charge.kind === 'not_charged'
      ? t('common:ride_charge.not_charged')
      : formatCUP(charge.cup);
  const headingNote = paid || charge.kind === 'not_charged'
    ? null
    : charge.kind === 'cancellation_fee'
      ? t('common:ride_charge.cancellation_fee')
      : t('common:ride_charge.estimated');
  const keepRow = commissionConfirmed && subsidyKnown ? { label: t('trip.you_keep'), value: formatCUP(netEarnings) } : null;
  // The three figures have their own label (DriverPaymentLine), read before this one.
  const fareCardLabel = [
    ...(paymentView ? [] : [paid ? t('a11y.fare_amount', { ns: 'common', amount: heading }) : [headingNote, heading].filter(Boolean).join(': ')]),
    ...[...rows, ...moneyRows, ...(keepRow ? [keepRow] : [])].map((r) => `${r.label}: ${r.value}`),
  ].join(', ');
  const toneText: Record<FareRow['tone'], { variant: 'caption' | 'bodySmall'; className?: string; color?: 'primary' }> = {
    main: { variant: 'caption', color: 'primary' },
    muted: { variant: 'caption', color: 'primary', className: 'opacity-40' },
    warn: { variant: 'caption', className: 'text-orange-400' },
    minus: { variant: 'bodySmall', className: 'text-red-400' },
    plus: { variant: 'bodySmall', className: 'text-green-600' },
    total: { variant: 'bodySmall', color: 'primary' },
  };
  const paymentLabel = ride.payment_method === 'mixed'
    ? t('rider:payment.mixed', { defaultValue: 'Mixto' })
    : ride.payment_method === 'cash' ? t('trip.cash') : t('trip.tricicoin');

  return (
    <Screen scroll bg="lightPrimary" statusBarStyle="dark-content" padded>
      <View className="pt-4 pb-8">
        {/* Header */}
        <Pressable onPress={() => router.back()} className="mb-4" accessibilityRole="button" accessibilityLabel={t('common:back')}>
          <Text variant="body" color="accent">← {t('common:back', { defaultValue: 'Volver' })}</Text>
        </Pressable>

        <View className="flex-row items-center justify-between mb-4">
          <Text variant="h3" color="primary">{t('trip.trip_detail', { defaultValue: 'Detalle del viaje' })}</Text>
          <View className={`px-3 py-1 rounded-full ${statusPill.bg}`}>
            <Text variant="caption" className={statusPill.text}>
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

        {/* Route */}
        <Card theme="light" variant="filled" padding="md" className="bg-white mb-4">
          <View className="flex-row items-start mb-3" accessible={true} accessibilityLabel={t('a11y.pickup_address', { ns: 'common', address: ride.pickup_address })}>
            <View className="w-3 h-3 rounded-full bg-primary-500 mt-1 mr-3" />
            <View className="flex-1">
              <Text variant="caption" color="primary" className="opacity-50">{t('trip.pickup_address')}</Text>
              <Text variant="bodySmall" color="primary">{ride.pickup_address}</Text>
            </View>
          </View>
          <View className="flex-row items-start" accessible={true} accessibilityLabel={t('a11y.dropoff_address', { ns: 'common', address: ride.dropoff_address })}>
            <View className="w-3 h-3 rounded-full bg-neutral-400 mt-1 mr-3" />
            <View className="flex-1">
              <Text variant="caption" color="primary" className="opacity-50">{t('trip.dropoff_address')}</Text>
              <Text variant="bodySmall" color="primary">{ride.dropoff_address}</Text>
            </View>
          </View>
        </Card>

        {/* Fare + Commission */}
        <Card theme="light" variant="filled" padding="lg" className="bg-white mb-4">
          {/* TG-109: what the driver collected, the commission and what stayed, with the names of
              every other screen. Only what the server confirmed: no "~" on a past trip. */}
          {paymentView && (
            <DriverPaymentLine
              ride={paymentRide}
              commissionRate={commissionRate}
              lead="auto"
              tone="light"
              confirmedOnly
              past
              testID="trip-detail-payment"
            />
          )}
          <View accessible={true} accessibilityLabel={fareCardLabel}>
          {!paymentView && (
            <>
              <Text variant="h2" color="accent" className="text-center mb-1">{heading}</Text>
              {headingNote && (
                <Text variant="caption" color="primary" className="text-center opacity-60">{headingNote}</Text>
              )}
              <View className="h-3" />
            </>
          )}

          {/* TG-332: the fare is the price agreed when the ride was requested
              (estimate snapshot, strict pricing parity), plus the waiting charge.
              Recomputing base + km x rate + min x rate from the stored rates never
              added up to it (3,040 showed as 0 + 1,565 + 0), so, like the rider's
              detail and the web, each line here is an amount the ride already has
              and they add up: trip fare + wait = total; total - commission + tip =
              what the driver keeps. Distance and time are information only. */}
          {rows.map((r) => {
            const tone = toneText[r.tone];
            const labelClass = r.tone === 'main' ? 'opacity-60' : tone.className;
            return (
              <View key={r.key} className="flex-row justify-between mb-1">
                <Text variant={tone.variant} color={tone.color} className={labelClass}>{r.label}</Text>
                <Text variant={tone.variant} color={tone.color} className={tone.className}>{r.value}</Text>
              </View>
            );
          })}

          {paid && (
            <>
              <View className="h-px bg-[#E2E8F0] my-2" />
              {moneyRows.map((r) => {
                const tone = r.tone === 'main' ? toneText.total : toneText[r.tone];
                const isPlus = r.tone === 'plus';
                // An added amount never breaks: its name ("Aporte de TriciGo por descuentos") takes a
                // second line, and with large text the whole amount goes below, as in Earnings.
                return (
                  <View key={r.key} className="flex-row justify-between mb-2" style={isPlus ? { flexWrap: 'wrap', columnGap: 8 } : undefined}>
                    <Text
                      variant="bodySmall"
                      color={isPlus ? undefined : 'primary'}
                      className={isPlus ? tone.className : 'opacity-60'}
                      style={isPlus ? { flexGrow: 1, flexShrink: 1, flexBasis: r.label.includes(' ') ? '45%' : 'auto' } : undefined}
                    >
                      {r.label}
                    </Text>
                    <Text
                      variant="bodySmall"
                      color={tone.color}
                      className={tone.className}
                      style={isPlus ? { flexShrink: 0, marginLeft: 'auto', textAlign: 'right' } : undefined}
                    >
                      {r.value}
                    </Text>
                  </View>
                );
              })}
              {keepRow && (
                <>
                  <View className="h-px bg-[#E2E8F0] my-2" />
                  <View className="flex-row justify-between mb-2">
                    <Text variant="bodySmall" color="primary">{keepRow.label}</Text>
                    <Text variant="bodySmall" color="primary">{keepRow.value}</Text>
                  </View>
                  {/* La comisión de un viaje cobrado se descuenta del saldo TriciCoin del conductor.
                      En efectivo ya lo dice la nota de las tres cifras. */}
                  {paymentView?.kind !== 'cash' && (
                    <Text variant="caption" color="primary" className="opacity-40 mt-1">
                      {t('trip.commission_deducted', { defaultValue: 'Se descuenta de tu saldo TriciCoin (1 CUP = 1 TriciCoin)' })}
                    </Text>
                  )}
                </>
              )}
            </>
          )}
          </View>
        </Card>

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
                <Text variant="caption" color="primary" className="opacity-50">{t('trip.distance')}</Text>
                <Text variant="body" color="primary" className="font-semibold">
                  {((ride.actual_distance_m ?? ride.estimated_distance_m) / 1000).toFixed(1)} km
                </Text>
              </View>
              <View accessible={true} accessibilityLabel={t('a11y.stat_duration', { ns: 'common', value: `${Math.round((ride.actual_duration_s ?? ride.estimated_duration_s) / 60)} min` })}>
                <Text variant="caption" color="primary" className="opacity-50">{t('trip.duration')}</Text>
                <Text variant="body" color="primary" className="font-semibold">
                  {Math.round((ride.actual_duration_s ?? ride.estimated_duration_s) / 60)} min
                </Text>
              </View>
              <View accessible={true} accessibilityLabel={t('a11y.stat_payment', { ns: 'common', value: paymentLabel })}>
                <Text variant="caption" color="primary" className="opacity-50">{t('trip.payment')}</Text>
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
            <Text variant="caption" color="primary" className="opacity-50">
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
              <Text variant="caption" color="primary" className="opacity-50">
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
            <Text variant="caption" color="primary" className="opacity-50">{t('trip.created')}</Text>
            <Text variant="caption" color="primary">{formatTimestamp(ride.created_at, 'absolute')}</Text>
          </View>
          {ride.accepted_at && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="primary" className="opacity-50">{t('trip.accepted')}</Text>
              <Text variant="caption" color="primary">{formatTimestamp(ride.accepted_at, 'absolute')}</Text>
            </View>
          )}
          {ride.completed_at && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="primary" className="opacity-50">{t('trip.completed_at')}</Text>
              <Text variant="caption" color="primary">{formatTimestamp(ride.completed_at, 'absolute')}</Text>
            </View>
          )}
          {ride.canceled_at && (
            <View className="flex-row justify-between mb-1">
              <Text variant="caption" color="primary" className="opacity-50">{t('trip.canceled_at')}</Text>
              <Text variant="caption" color="primary">{formatTimestamp(ride.canceled_at, 'absolute')}</Text>
            </View>
          )}
        </Card>
      </View>
    </Screen>
  );
}
