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
import { disputeService, lostItemService, blockService, notificationService, rideReceiptErrorReason, fetchDiscountCovers } from '@tricigo/api';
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
  // What the server paid for the rider's discount (TG-109); null until read, or if the ledger
  // could not be read (the line then recomputes it and says "~").
  const [discountCover, setDiscountCover] = useState<number | null>(null);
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
        if (!cancelled) {
          setRide(rideData);
          setPricing(pricingData);

          // Fetch dispute if ride is disputed
          if (rideData && (rideData.status === 'disputed' || rideData.status === 'completed')) {
            try {
              const d = await disputeService.getDisputeByRide(id);
              if (!cancelled) setDispute(d);
            } catch { /* no dispute */ }
          }

          // What the server paid the driver for the rider's discount, read from the ledger. Not
          // awaited: the screen shows meanwhile, with what stays marked "~" until it arrives.
          if (rideData && isPaidTrip(rideData) && hasCoveredDiscount(rideData)) {
            fetchDiscountCovers([id])
              .then((covers) => { if (!cancelled) setDiscountCover(covers.get(id) ?? 0); })
              .catch(() => { /* the line recomputes it, marked "~" */ });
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

  const fare = ride.final_fare_cup ?? ride.estimated_fare_cup;
  const charge = rideCharge(ride);
  // A disputed ride was completed and paid, and is under review: its own pill,
  // not the red "Cancelado" one.
  const rowStatus = tripHistoryStatus(ride.status);
  const statusPill = {
    completed: { bg: 'bg-green-100', text: 'text-green-700', label: t('trips_history.completed') },
    disputed: { bg: 'bg-amber-100', text: 'text-amber-800', label: t('trips_history.disputed', { defaultValue: 'En disputa' }) },
    canceled: { bg: 'bg-red-100', text: 'text-red-700', label: t('trips_history.canceled') },
  }[rowStatus];
  // TG-109: the same three figures as the close ("Cobras en efectivo", "Comisión", "Te quedan").
  // Only the final snapshot holds the commission the server charged; the estimate's was never
  // charged, so with it the figures stay estimates ("~").
  const paymentRide = {
    ...ride,
    commission_amount: pricing?.snapshot_type === 'final' ? pricing.commission_amount : null,
    discount_cover_cup: discountCover,
  };
  const commissionRate = pricing?.commission_rate;
  const hasPaymentLine = driverPaymentView(paymentRide, commissionRate) != null;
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

        {/* The ride's money (TG-109): what the driver collected, the commission and what stayed.
            A canceled ride was never charged (TG-123). */}
        <Card theme="light" variant="filled" padding="lg" className="bg-white mb-4">
          {ride.status === 'canceled' ? (
            <Text variant="body" color="primary" testID="trip-detail-charge">
              {charge.kind === 'cancellation_fee'
                ? `${t('common:ride_charge.cancellation_fee')}: ${formatCUP(charge.cup)}`
                : t('common:ride_charge.not_charged')}
            </Text>
          ) : hasPaymentLine ? (
            <DriverPaymentLine
              ride={paymentRide}
              commissionRate={commissionRate}
              lead="auto"
              tone="light"
              testID="trip-detail-payment"
            />
          ) : (
            // A method the line does not cover (a card ride) or a disputed ride never charged: the
            // fare, said as charged only when the server charged it.
            <Text variant="body" color="primary" testID="trip-detail-charge">
              {charge.kind === 'charged'
                ? `${t('trip.total_fare', { defaultValue: 'Tarifa total' })}: ${formatCUP(ride.final_fare_cup ?? charge.cup)}`
                : `${t('common:ride_charge.estimated')}: ~${formatCUP(charge.cup)}`}
            </Text>
          )}

          {/* How the fare was made up. */}
          {pricing && ride.status !== 'canceled' && (
            <>
              <View className="h-px bg-[#E2E8F0] my-2" />
              <View className="flex-row justify-between mb-1">
                <Text variant="caption" color="primary" className="opacity-40">
                  {t('trip.base_fare', { defaultValue: 'Tarifa base' })}
                </Text>
                <Text variant="caption" color="primary" className="opacity-40">{formatCUP(pricing.base_fare ?? 0)}</Text>
              </View>
              <View className="flex-row justify-between mb-1">
                <Text variant="caption" color="primary" className="opacity-40">
                  {t('trip.distance_charge', { defaultValue: 'Distancia' })} ({((ride.actual_distance_m ?? ride.estimated_distance_m ?? 0) / 1000).toFixed(1)} km)
                </Text>
                <Text variant="caption" color="primary" className="opacity-40">
                  {formatCUP(Math.round(((ride.actual_distance_m ?? ride.estimated_distance_m ?? 0) / 1000) * (pricing.per_km_rate ?? 0)))}
                </Text>
              </View>
              <View className="flex-row justify-between mb-1">
                <Text variant="caption" color="primary" className="opacity-40">
                  {t('trip.time_charge', { defaultValue: 'Tiempo' })} ({Math.round((ride.actual_duration_s ?? ride.estimated_duration_s ?? 0) / 60)} min)
                </Text>
                <Text variant="caption" color="primary" className="opacity-40">
                  {formatCUP(Math.round(((ride.actual_duration_s ?? ride.estimated_duration_s ?? 0) / 60) * (pricing.per_minute_rate ?? 0)))}
                </Text>
              </View>
              {(ride.surge_multiplier ?? 1) > 1 && (
                <View className="flex-row justify-between mb-1">
                  <Text variant="caption" className="text-orange-400">
                    {t('trip.surge', { defaultValue: 'Mal tiempo' })} {(ride.surge_multiplier ?? 1).toFixed(1)}x
                  </Text>
                  <Text variant="caption" className="text-orange-400">+{formatCUP(Math.round(fare * (1 - 1 / (ride.surge_multiplier ?? 1))))}</Text>
                </View>
              )}
              <View className="flex-row justify-between mt-1">
                <Text variant="caption" color="primary" className="opacity-60">
                  {t('trip.total_fare', { defaultValue: 'Tarifa total' })}
                </Text>
                <Text variant="caption" color="primary" className="opacity-60">{formatCUP(fare)}</Text>
              </View>
            </>
          )}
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
