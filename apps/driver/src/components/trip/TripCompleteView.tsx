/**
 * TripCompleteView — Midnight Ember edition (PR-B).
 *
 * Post-trip experience: large earnings amount, trip summary, commission
 * breakdown, mixed-payment cobranza split, tip received banner, surge
 * indicator, excess-distance justification (BUG-222), rider rating, the
 * "Listo" CTA, and the optional receipt download (native only) at the end.
 *
 * v2 tokenization:
 *   - Hero earnings: `state.success` + `text.heroLg` (was raw `#22C55E`
 *     + `variant="h2"`).
 *   - Checkmark circle: `state.success` background (was `bg-success`
 *     Tailwind class).
 *   - Commission card: raw `<View>` + `map.bg.elevated` (was `<Card
 *     forceDark>` + `bg-[#1a1a2e]`).
 *   - Tip card: same migration.
 *   - "Tarifa total" / "Comisión" labels: `text.secondary`.
 *   - Commission deduction value: `state.danger`.
 *   - Net earnings value: `accent[500]` to match the IncomingRideCard
 *     hero color so "Ganas" reads consistently across screens.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Platform, useWindowDimensions } from 'react-native';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';
import { formatCUP, formatTRC, generateReceiptHTML, triggerHaptic } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { walletService, rideService, notificationService, rideReceiptErrorReason } from '@tricigo/api';
import type { RideWithRider } from '@tricigo/types';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverRideActions } from '@/hooks/useDriverRide';
import { useDriverStore } from '@/stores/driver.store';
import { completedTripDistance } from '@/utils/completedTripDistance';
import { midnightEmber } from '@tricigo/theme';
import { isPaidTrip } from '@/utils/tripHistoryStatus';
import { RiderRatingSheet } from '../RiderRatingSheet';
import { ExcessDistanceSheet } from '../ExcessDistanceSheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WEB_SHEET_HANDLE_H, tripSheetMapTopInset, tripSheetTopInset, webTripSheetMax } from '@/utils/tripSheet';

interface TripCompleteViewProps {
  /**
   * Rendered inside the summary sheet with the sheet's top limit: the trip view passes the sheet
   * measurer, so the map keeps its camera and «Recentrar» above this sheet once it replaces the
   * trip sheet (TG-108, R3).
   */
  sheetMeasure?: (sheetTopInset: number) => React.ReactNode;
  /** Web only: the summary panel's rendered height, each time it changes (TG8-08). */
  onWebHeight?: (height: number) => void;
  /**
   * Web only: the trip map's measured height (the screen under it, with the tab bar back once the
   * trip is done). The summary panel stops under the header and the logo's strip (TG8-08).
   */
  webMapHeight?: number | null;
  /** Web only: the floating header's measured bottom (TG8-C3-06). */
  webTopCover?: number | null;
}

export function TripCompleteView({ sheetMeasure, onWebHeight, webMapHeight, webTopCover }: TripCompleteViewProps = {}) {
  const { t } = useTranslation('driver');
  const insets = useSafeAreaInsets();
  const { height: windowH } = useWindowDimensions();
  const sheetTopInset = tripSheetMapTopInset({ windowH, topInset: tripSheetTopInset(insets.top) });
  // TG8-08: on the web the panel grows with its content up to 85 %; it stops where the logo's
  // strip under the floating header begins, like the home sheet. Its content scrolls.
  // TG8-C3-06/07: the header as measured, and the cap only while the handle and a row fit.
  const webTop = Math.max(tripSheetTopInset(insets.top), typeof webTopCover === 'number' && Number.isFinite(webTopCover) ? webTopCover : 0);
  const webMaxHeight = Platform.OS === 'web'
    ? webTripSheetMax({ mapHeight: webMapHeight, top: webTop, fixed: WEB_SHEET_HANDLE_H })
    : undefined;
  const [sendingReceipt, setSendingReceipt] = useState(false);
  const receiptInFlight = useRef(false);
  const activeTrip = useDriverRideStore((s) => s.activeTrip);
  const driverProfile = useDriverStore((s) => s.profile);
  const { clearCompletedTrip } = useDriverRideActions();
  const [commissionRate, setCommissionRate] = useState(0.15);
  const [rideWithRider, setRideWithRider] = useState<RideWithRider | null>(null);
  const [showRating, setShowRating] = useState(true);
  // BUG-222: show excess-distance justification modal first if driver
  // exceeded 1.3× the estimated distance and hasn't yet provided a reason.
  const excessMeters = activeTrip?.excess_distance_uncharged_m ?? 0;
  const alreadyJustified = !!activeTrip?.excess_distance_reason;
  const [showExcessSheet, setShowExcessSheet] = useState(excessMeters > 0 && !alreadyJustified);
  // Receipt-download in-flight flag. Declared here with the other hooks
  // so it sits ABOVE the `if (!activeTrip) return null` guard below —
  // calling useState after an early return violates rules-of-hooks.
  const [downloadingReceipt, setDownloadingReceipt] = useState(false);

  useEffect(() => {
    walletService.getConfigValue('commission_rate')
      .then((val) => {
        if (val) {
          const parsed = parseFloat(String(val).replace(/"/g, ''));
          if (!isNaN(parsed) && parsed > 0 && parsed < 1) setCommissionRate(parsed);
        }
      })
      .catch(() => { /* best-effort: use default 0.15 */ });
  }, []);

  // Fetch rider info for rating
  useEffect(() => {
    if (!activeTrip) return;
    rideService.getRideWithRider(activeTrip.id)
      .then(setRideWithRider)
      .catch(() => { /* best-effort: rating still works without rider info */ });
  }, [activeTrip?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Realtime tip: the rider adds the tip AFTER the driver reaches this screen,
  // so activeTrip.tip_amount is 0 on mount and the "¡Recibiste una propina!"
  // banner never appeared. Poll the ride for a short window so the tip (and any
  // late mixed-split write) shows up without leaving the screen. We poll — not
  // postgres_changes — for parity with the rider app, which polls the rides row.
  useEffect(() => {
    if (!activeTrip || activeTrip.status !== 'completed') return;
    if ((activeTrip.tip_amount ?? 0) > 0) return; // already have it
    const rideId = activeTrip.id;
    let cancelled = false;
    let polls = 0;
    const MAX_POLLS = 20; // ~2 min at 6 s
    const interval = setInterval(async () => {
      polls += 1;
      if (cancelled || polls > MAX_POLLS) { clearInterval(interval); return; }
      try {
        const fresh = await rideService.getRideWithRider(rideId);
        if (cancelled || !fresh) return;
        const current = useDriverRideStore.getState().activeTrip;
        if (!current || current.id !== rideId) { clearInterval(interval); return; }
        const newTip = fresh.tip_amount ?? 0;
        if (newTip > (current.tip_amount ?? 0)) {
          triggerHaptic('success');
          useDriverRideStore.getState().updateActiveTrip({
            ...current,
            tip_amount: newTip,
            wallet_amount_cup: fresh.wallet_amount_cup ?? current.wallet_amount_cup,
            cash_amount_cup: fresh.cash_amount_cup ?? current.cash_amount_cup,
            updated_at: fresh.updated_at ?? current.updated_at,
          });
          clearInterval(interval); // got the tip — stop polling
        }
      } catch { /* best-effort */ }
    }, 6000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [activeTrip?.id, activeTrip?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleEmailReceipt() {
    if (!activeTrip || receiptInFlight.current) return;
    receiptInFlight.current = true;
    setSendingReceipt(true);
    try {
      await notificationService.sendRideReceipt(activeTrip.id, 'driver');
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

  if (!activeTrip) return null;

  const ratingShown = !showExcessSheet && showRating && !!rideWithRider && !!driverProfile?.user_id;
  /** The excess-distance reason or the rider's rating is still on screen, with its own button. */
  const awaitingInput = showExcessSheet || ratingShown;

  const fare = activeTrip.final_fare_cup ?? activeTrip.estimated_fare_cup;
  const waitCharge = activeTrip.wait_time_charge_cup ?? 0;
  const waitMinutes = activeTrip.wait_time_minutes ?? 0;
  // BUG-fare-display-parity: usar `commission_amount` snapshoteado del
  // RPC return (vía driver.completeRide → CompleteRideResult). Antes
  // recalculaba `fare * commissionRate` LIVE, que driftaba con respecto
  // al PDF (que usa snapshot). Si la commission_rate cambió post-completion,
  // hero mostraba un número y PDF otro. Snapshot es la fuente de verdad.
  const snapshotCommission = (activeTrip as { commission_amount?: number | null }).commission_amount;
  const commissionAmount = snapshotCommission != null
    ? snapshotCommission
    : Math.round(fare * commissionRate);
  // Tip: 100% para el driver, suma al neto. Antes se mostraba como banner
  // separado pero la label "Ganancia neta" lo omitía → driver no sabía
  // si "Ganaste $500" incluía o no la propina.
  const tipAmount = activeTrip.tip_amount ?? 0;
  const netEarnings = fare - commissionAmount + tipAmount;
  const isCash = activeTrip.payment_method === 'cash' || activeTrip.payment_method === 'mixed';
  // Viajes en TriciCoin: mostrar los montos con etiqueta TRC (1 TRC = 1 CUP,
  // mismo número) — el conductor cobra en su saldo TriciCoin. Espeja
  // RideCompleteView (showTrc = payment_method === 'tricicoin').
  const isTrc = activeTrip.payment_method === 'tricicoin';
  const fmtMoney = (cup: number) => (isTrc ? formatTRC(cup) : formatCUP(cup));

  // BUG-291: defensive display clamp. If actual_distance_m landed on a
  // garbage value (e.g. corrupt GPS samples summed to thousands of km)
  // and the BD wasn't redeployed yet with the new RPC, we still don't
  // want to flash "24,619.93 km" in the trip summary. Clamp to the
  // chargeable distance: estimated × 1.3 if known, else 100km ceiling.
  const HARD_DISTANCE_CEILING_M = 100_000; // 100 km
  const rawActualM = activeTrip.actual_distance_m ?? 0;
  const estimatedM = activeTrip.estimated_distance_m ?? 0;
  const sanityCapM = estimatedM > 0
    ? Math.min(estimatedM * 1.3, HARD_DISTANCE_CEILING_M)
    : HARD_DISTANCE_CEILING_M;
  const displayDistanceM = Math.min(rawActualM, sanityCapM);
  const distanceWasCapped = rawActualM > sanityCapM;
  // TG-96: "0.0 km" when no distance was measured. The estimate, labelled as one, or nothing.
  const distance = completedTripDistance(displayDistanceM, estimatedM);
  const distancePart = !distance
    ? ''
    : distance.estimated
      ? `${t('trip.distance_estimated', { km: distance.km, defaultValue: '{{km}} km estimados' })} · `
      : `${distance.km} km · `;

  const handleDownloadReceipt = async () => {
    if (!activeTrip || downloadingReceipt) return;
    setDownloadingReceipt(true);
    try {
      const data = await rideService.getReceiptData(activeTrip.id, 'driver');
      // Localise the raw payment_method enum on the way out.
      const paymentLabel =
        activeTrip.payment_method === 'cash'
          ? t('payment.cash', { defaultValue: 'Efectivo' })
          : activeTrip.payment_method === 'corporate'
            ? t('payment.corporate', { defaultValue: 'Cuenta corporativa' })
            : activeTrip.payment_method === 'mixed'
              ? t('payment.mixed', { defaultValue: 'Mixto' })
              : 'TriciCoin';
      const html = generateReceiptHTML({ ...data, paymentMethod: paymentLabel });
      const { uri } = await Print.printToFileAsync({ html, base64: false });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: t('trip.receipt_dialog_title', { defaultValue: 'Recibo de TriciGo' }) });
      } else {
        // Print succeeded but Share is unavailable on this device — let
        // the user know the PDF still exists. Previously this silently
        // did nothing, which the QA team interpreted as "doesn't work".
        Toast.show({
          type: 'info',
          text1: t('trip.receipt_saved', {
            defaultValue: 'Recibo guardado',
          }),
          text2: t('trip.receipt_saved_subtitle', {
            defaultValue: 'Compartir no está disponible en este dispositivo.',
          }),
        });
      }
    } catch (err) {
      // BUG-291: surface failures via Toast instead of console-only.
      // Most common causes in the field:
      //   - Receipt data RPC failed (network / not-yet-completed ride)
      //   - expo-print failed to render the HTML (e.g. base64 image)
      //   - expo-sharing dialog dismissed mid-flow
      // Whatever the cause, the driver was tapping a dead button.
      console.error('[Receipt] generation failed:', err);
      Toast.show({
        type: 'error',
        text1: t('trip.receipt_error', {
          defaultValue: 'No se pudo generar el recibo',
        }),
        text2: t('trip.receipt_error_subtitle', {
          defaultValue: 'Prueba de nuevo en un momento.',
        }),
      });
    } finally {
      setDownloadingReceipt(false);
    }
  };

  // Reusable card style for the commission + tip sections.
  const surfaceCard = {
    width: '100%' as const,
    backgroundColor: midnightEmber.map.bg.elevated,
    borderColor: midnightEmber.map.line.hairline,
    borderWidth: 1,
    borderRadius: midnightEmber.radius.card,
    padding: 14,
    marginBottom: 16,
  };

  return (
    <DraggableSheet
      snapPoints={['50%', '90%']}
      initialIndex={0}
      theme="dark"
      scrollable
      // Stops under the floating header and the map band, like the trip sheet (TG-96 point 12,
      // TG-108): fully up, the camera's center stays in view.
      topInset={sheetTopInset}
      onWebHeight={onWebHeight}
      style={webMaxHeight !== undefined ? { maxHeight: webMaxHeight } : undefined}
    >
      {sheetMeasure?.(sheetTopInset)}
      <View style={{ paddingTop: 24, alignItems: 'center' }}>
        {/* Earnings hero — large success amount at top */}
        {activeTrip.final_fare_cup != null && (
          <Text
            style={{
              ...midnightEmber.text.heroLg,
              color: midnightEmber.state.success,
              textAlign: 'center',
              marginBottom: 8,
            }}
          >
            {t('trip.earned_this_ride', {
              /* BUG-fare-driver-hero-gross: el hero ahora muestra GROSS
                 (tarifa cobrada al cliente), no el NET. El driver y el
                 cliente ven el mismo número, y el breakdown abajo aclara
                 la comisión. El i18n string también cambia: ahora dice
                 "Tarifa del viaje: $X" en lugar de "+$X este viaje". */
              amount: fmtMoney(fare),
            })}
          </Text>
        )}

        {/* Checkmark circle */}
        <View
          style={{
            width: 80,
            height: 80,
            borderRadius: 40,
            backgroundColor: midnightEmber.state.success,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 16,
          }}
        >
          <Ionicons name="checkmark" size={40} color={midnightEmber.map.text.onAccent} />
        </View>

        <Text
          variant="h3"
          style={{ color: midnightEmber.map.text.primary, marginBottom: 8 }}
        >
          {t('trip.trip_completed')}
        </Text>

        {/* Compressed trip summary — single line.
            BUG-291: shows the clamped distance, not the raw actual_distance_m.
            Without this guard, a corrupt GPS sum (e.g. 24,619 km on a 2 km
            trip) would surface as "24619.9 km" in the summary even though
            the customer was only billed for the capped chargeable portion. */}
        <Text
          variant="bodySmall"
          style={{
            color: midnightEmber.map.text.secondary,
            textAlign: 'center',
            marginBottom: distanceWasCapped ? 4 : 12,
          }}
        >
          {fmtMoney(activeTrip.final_fare_cup ?? activeTrip.estimated_fare_cup)} · {distancePart}{Math.ceil((activeTrip.actual_duration_s || 0) / 60)} min
        </Text>
        {distanceWasCapped && (
          <Text
            variant="caption"
            style={{
              color: midnightEmber.map.text.tertiary,
              textAlign: 'center',
              marginBottom: 12,
            }}
          >
            {t('trip.distance_clamped', {
              defaultValue: 'Distancia ajustada por la app — GPS inconsistente.',
            })}
          </Text>
        )}

        {/* Commission breakdown */}
        <View style={surfaceCard}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary }}>
              {t('trip.total_fare', { defaultValue: 'Tarifa total' })}
            </Text>
            <Text variant="bodySmall" style={{ color: midnightEmber.map.text.primary }}>
              {fmtMoney(fare)}
            </Text>
          </View>
          {/* TG-36: the fare already includes the waiting at the pickup (calculate_wait_charge);
              this line says how much of it was waiting, so the driver knows it was paid. */}
          {waitCharge > 0 && (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
              <Text variant="caption" style={{ color: midnightEmber.map.text.tertiary }}>
                {waitMinutes > 0
                  ? t('trip.wait_included', { minutes: waitMinutes, defaultValue: 'Incluye espera de {{minutes}} min' })
                  : t('trip.wait_included_no_minutes', { defaultValue: 'Incluye espera' })}
              </Text>
              <Text variant="caption" style={{ color: midnightEmber.map.text.tertiary }}>
                {fmtMoney(waitCharge)}
              </Text>
            </View>
          )}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary }}>
              {/* BUG-fare-display-parity: % efectivo del snapshot, no
                  hardcoded 15. Útil cuando ride es corporativo (rate ≠ 15) o
                  cuando platform_config cambia globalmente. */}
              {t('trip.platform_commission_pct', {
                defaultValue: 'Comisión plataforma ({{pct}}%)',
                pct: Math.round((commissionAmount / Math.max(fare, 1)) * 100),
              })}
            </Text>
            <Text variant="bodySmall" style={{ color: midnightEmber.state.danger }}>
              {/* BUG-fare-driver-hero-gross: agregar `(= X TC)` para aclarar
                 que la comisión se descuenta del saldo TriciCoin del driver
                 (peg 1:1 con CUP, mismo valor numérico). */}
              -{formatCUP(commissionAmount)} {t('trip.tc_equivalent', { tc: commissionAmount, defaultValue: '(= {{tc}} TriciCoin)' })}
            </Text>
          </View>
          {tipAmount > 0 && (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
              <Text variant="bodySmall" style={{ color: midnightEmber.state.success }}>
                {t('trip.tip', { defaultValue: 'Propina' })}
              </Text>
              <Text variant="bodySmall" style={{ color: midnightEmber.state.success }}>
                +{fmtMoney(tipAmount)}
              </Text>
            </View>
          )}
          {/* BUG-fare-driver-hero-gross: removido el bloque "Te llevas / Cobras
             en efectivo" + separator anterior. El hero arriba ya muestra el
             GROSS (lo cobrado al cliente) y el breakdown muestra la comisión.
             Mostrar también el NET aquí era redundante y confundía. */}
          <Text
            variant="caption"
            style={{ color: midnightEmber.map.text.tertiary, marginTop: 4 }}
          >
            {/* Caption siempre visible (no solo en cash): la comisión SIEMPRE
               se descuenta del saldo TC del driver, independientemente del
               payment_method (confirmado con user 2026-05-24). */}
            {t('trip.commission_deducted', { defaultValue: 'Se descuenta de tu saldo TriciCoin (1 CUP = 1 TriciCoin)' })}
          </Text>
          {activeTrip.payment_method === 'mixed' && (
            <View
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: midnightEmber.radius.input,
                backgroundColor: midnightEmber.map.bg.surface,
              }}
            >
              <Text
                variant="body"
                style={{
                  color: midnightEmber.map.text.primary,
                  fontWeight: '700',
                  marginBottom: 4,
                }}
              >
                {t('trip.collect_cash_amount', {
                  amount: formatCUP(activeTrip.cash_amount_cup ?? Math.round(fare * 0.5)),
                })}
              </Text>
              <Text
                variant="caption"
                style={{ color: midnightEmber.map.text.tertiary }}
              >
                {t('trip.wallet_portion', {
                  amount: formatCUP(activeTrip.wallet_amount_cup ?? Math.round(fare * 0.5)),
                })}
              </Text>
            </View>
          )}
        </View>

        {/* Tip received */}
        {(activeTrip.tip_amount ?? 0) > 0 && (
          <View style={surfaceCard}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons
                  name="gift-outline"
                  size={16}
                  color={midnightEmber.map.text.primary}
                />
                <Text variant="body" style={{ color: midnightEmber.map.text.primary }}>
                  {t('trip.tip_received', {
                    amount: formatTRC(activeTrip.tip_amount!),
                    defaultValue: '¡Recibiste una propina de {{amount}}!',
                  })}
                </Text>
              </View>
              <Text
                variant="body"
                style={{ color: midnightEmber.accent[500], fontWeight: '700' }}
              >
                +{formatTRC(activeTrip.tip_amount!)}
              </Text>
            </View>
          </View>
        )}

        {/* Surge indicator */}
        {(activeTrip.surge_multiplier ?? 1) > 1 && (
          <Text
            variant="caption"
            style={{
              color: midnightEmber.map.text.tertiary,
              textAlign: 'center',
              marginBottom: 16,
            }}
          >
            {t('trip.surge_active', {
              multiplier: activeTrip.surge_multiplier,
            })}
          </Text>
        )}

        {/* BUG-222: excess-distance justification (shown FIRST, blocks rating) */}
        {showExcessSheet && (
          <View style={{ width: '100%', marginBottom: 12 }}>
            <ExcessDistanceSheet
              rideId={activeTrip.id}
              excessMeters={excessMeters}
              chargeableM={Math.max(0, (activeTrip.actual_distance_m ?? 0) - excessMeters)}
              actualM={activeTrip.actual_distance_m ?? 0}
              onComplete={() => setShowExcessSheet(false)}
            />
          </View>
        )}

        {/* Rider rating (only after excess sheet dismissed) */}
        {ratingShown && rideWithRider && driverProfile?.user_id && (
          <View style={{ width: '100%', marginBottom: 12 }}>
            <RiderRatingSheet
              rideId={activeTrip.id}
              reviewerId={driverProfile.user_id}
              riderId={rideWithRider.customer_id}
              riderName={rideWithRider.rider_name}
              riderAvatarUrl={rideWithRider.rider_avatar_url}
              onComplete={clearCompletedTrip}
              onSkip={() => setShowRating(false)}
            />
          </View>
        )}

        {/* One main action at a time (TG-114): while the driver still has the
            excess-distance reason or the rider's rating in front of them, that
            sheet's button is the main one and "Listo" steps back. */}
        <Button
          title={t('trip.done', { defaultValue: 'Listo' })}
          variant={awaitingInput ? 'outline' : 'primary'}
          size="lg"
          fullWidth
          forceDark
          onPress={() => {
            // UX: give positive feedback on trip dismissal instead of an
            // abrupt cut to the home "searching" screen. Haptic + toast
            // make the transition feel intentional and celebrate the driver.
            triggerHaptic('success');
            Toast.show({
              type: 'success',
              text1: t('trip.done_toast_title', { defaultValue: '¡Viaje cobrado!' }),
              text2: t('trip.done_toast_subtitle', { defaultValue: 'Buscando tu próximo viaje...' }),
              visibilityTime: 2500,
            });
            clearCompletedTrip();
          }}
        />

        {/* Receipt download: native-only, a text button at the end, under the
            trip's result and the main action (TG-114: it was the first button
            on the screen).
            BUG-291: surfaces loading state + error toast (previously silent
            console.error only, so the QA team saw a button that "does
            nothing" when generation failed). */}
        {Platform.OS !== 'web' && (
          <Button
            title={downloadingReceipt
              ? t('trip.downloading_receipt', { defaultValue: 'Generando recibo…' })
              : t('trip.download_receipt', { defaultValue: 'Descargar recibo' })}
            variant="ghost"
            size="md"
            fullWidth
            forceDark
            onPress={handleDownloadReceipt}
            loading={downloadingReceipt}
            disabled={downloadingReceipt}
            className="mt-2"
          />
        )}

        {/* TG-3: the receipt by e-mail, next to the download and as quiet (TG-114). */}
        {isPaidTrip(activeTrip) && (
          <Button
            title={sendingReceipt ? t('trip.email_receipt_sending') : t('trip.email_receipt')}
            variant="ghost"
            size="md"
            fullWidth
            forceDark
            onPress={handleEmailReceipt}
            loading={sendingReceipt}
            disabled={sendingReceipt}
          />
        )}
      </View>
    </DraggableSheet>
  );
}
