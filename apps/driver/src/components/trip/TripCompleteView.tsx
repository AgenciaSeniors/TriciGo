/**
 * TripCompleteView — Midnight Ember edition (PR-B).
 *
 * Post-trip experience: trip summary, the money (TG-109: the cash to collect, the
 * commission and what stays, as DriverPaymentLine shows them on every trip screen, or
 * that there is no cash to ask for), how the fare adds up (TG-36), tip received banner, surge
 * indicator, excess-distance justification (BUG-222), rider rating, the
 * "Listo" CTA, and the optional receipt download (native only) at the end.
 *
 * v2 tokenization:
 *   - Checkmark circle: `state.success` background (was `bg-success`
 *     Tailwind class).
 *   - Commission card: raw `<View>` + `map.bg.elevated` (was `<Card
 *     forceDark>` + `bg-[#1a1a2e]`).
 *   - Tip card: same migration.
 *   - Money lines: label `text.secondary`, amount `text.primary` (7:1 or
 *     more on the card; `state.danger` gave 4.3:1).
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
import {
  driverFare, driverFareRows, driverRideAmount, driverRideUnit, fareAmount, formatCUP, chargedMixed, generateReceiptHTML, triggerHaptic,
} from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { rideService, notificationService, rideReceiptErrorReason } from '@tricigo/api';
import { useDriverFareMoney } from '@tricigo/api/hooks/useDriverFareMoney';
import { useKeptReview } from '@tricigo/api/hooks/useKeptReview';
import type { Ride, RideWithRider } from '@tricigo/types';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverRideActions } from '@/hooks/useDriverRide';
import { useDriverStore } from '@/stores/driver.store';
import { TripOffShift } from './TripOffShift';
import { completedTripDistance } from '@/utils/completedTripDistance';
import { midnightEmber } from '@tricigo/theme';
import { isPaidTrip } from '@/utils/tripHistoryStatus';
import { RiderRatingSheet } from '../RiderRatingSheet';
import { SubsidyUnreadNotice } from '../earnings/SubsidyUnreadNotice';
import { DriverPaymentLine } from './DriverPaymentLine';
import { ExcessDistanceSheet } from '../ExcessDistanceSheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WEB_SHEET_HANDLE_H, tripSheetMapTopInset, tripSheetTopInset, tripSummarySnapPoints, webTripSheetMax } from '@/utils/tripSheet';

/** One line of the driver's money. A screen reader hears the words and the amount together. */
function MoneyRow({ label, amount, said = amount, strong = false }: { label: string; amount: string; said?: string; strong?: boolean }) {
  const { fontScale } = useWindowDimensions();
  const variant = strong ? 'body' : 'bodySmall';
  const fontWeight = strong ? '700' as const : undefined;
  // With large text an amount goes whole to the next line: "2,600 CUP" broke in two.
  const largeText = fontScale > 1.3;
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${said}`}
      style={{ flexDirection: 'row', justifyContent: 'space-between', columnGap: 12, marginBottom: 6, ...(largeText ? { flexWrap: 'wrap' } : null) }}
    >
      <Text
        variant={variant}
        style={{
          color: strong ? midnightEmber.map.text.primary : midnightEmber.map.text.secondary, fontWeight, flexShrink: 1,
          ...(largeText ? { flexGrow: 1, flexBasis: '45%', minWidth: 90 * Math.min(fontScale, 2) } : null),
        }}
      >
        {label}
      </Text>
      <Text
        variant={variant}
        style={{
          color: midnightEmber.map.text.primary, fontWeight, textAlign: 'right', flexShrink: 1,
          ...(largeText ? { flexShrink: 0, maxWidth: '100%', marginLeft: 'auto' } : null),
        }}
      >
        {amount}
      </Text>
    </View>
  );
}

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
   * Web only: the measured height of the screen, with the tab bar back once the trip is done. The
   * summary panel stops under the header and the logo's strip (TG8-08).
   */
  webScreenHeight?: number | null;
  /** Web only: the floating header's measured bottom (TG8-C3-06). */
  webTopCover?: number | null;
}

export function TripCompleteView({ sheetMeasure, onWebHeight, webScreenHeight, webTopCover }: TripCompleteViewProps = {}) {
  const { t, i18n } = useTranslation('driver');
  const insets = useSafeAreaInsets();
  const { height: windowH } = useWindowDimensions();
  const sheetTopInset = tripSheetMapTopInset({ windowH, topInset: tripSheetTopInset(insets.top) });
  // Where the money card ends inside the sheet: the summary opens tall enough to show it (TG-109).
  const [moneyBottom, setMoneyBottom] = useState(0);
  const [bodyTop, setBodyTop] = useState(0);
  // TG8-08: on the web the panel grows with its content up to 85 %; it stops where the logo's
  // strip under the floating header begins, like the home sheet. Its content scrolls.
  // TG8-C3-06/07: the header as measured, and the cap only while the handle and a row fit.
  const webTop = Math.max(tripSheetTopInset(insets.top), typeof webTopCover === 'number' && Number.isFinite(webTopCover) ? webTopCover : 0);
  const webMaxHeight = Platform.OS === 'web'
    ? webTripSheetMax({ screenHeight: webScreenHeight, top: webTop, fixed: WEB_SHEET_HANDLE_H })
    : undefined;
  const [sendingReceipt, setSendingReceipt] = useState(false);
  const receiptInFlight = useRef(false);
  const activeTrip: (Ride & { commission_amount?: number | null }) | null = useDriverRideStore((s) => s.activeTrip);
  const driverProfile = useDriverStore((s) => s.profile);
  const { clearCompletedTrip } = useDriverRideActions();
  const moneyRead = useDriverFareMoney(activeTrip);
  const readMoney = moneyRead.value;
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
      await notificationService.sendRideReceipt(activeTrip.id, 'driver', i18n.language);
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

  // Rated without a connection: there is nothing left to fill in (TG-334).
  const rated = useKeptReview(activeTrip?.id, driverProfile?.user_id);
  if (!activeTrip) return null;

  const ratingShown = !showExcessSheet && showRating && !!rideWithRider && !!driverProfile?.user_id;
  /** The excess-distance reason or the rider's rating is still on screen, with its own button. */
  const awaitingInput = showExcessSheet || (ratingShown && !rated);

  const paidByCompany = activeTrip.payment_method === 'corporate';
  // TG-102: the trip's amounts in its unit, as the trip detail and the trips list (driverRideUnit):
  // TriciCoin when it goes to the driver's TriciCoin balance (1 TriciCoin = 1 CUP, the CUP number),
  // CUP in cash or mixed.
  const unit = driverRideUnit(activeTrip);
  const fmtMoney = (cup: number) => driverRideAmount(activeTrip, cup);
  // TG-36: the lines of the trip's detail, the PDF and the e-mail. The commission and the subsidy
  // are the ones the server recorded; until they are read, neither they nor what stays is worked
  // out here: the general rate gave a wrong commission on a company ride. The answer that closed the
  // ride already had the commission (TG-109), so on a ride with no discount to cover nothing waits.
  const discounted = (activeTrip.discount_amount_cup ?? 0) > (activeTrip.shared_ride_discount_cup ?? 0);
  const money = {
    commissionCup: readMoney?.commissionCup ?? activeTrip.commission_amount ?? null,
    commissionRate: readMoney?.commissionRate ?? null,
    subsidyCup: readMoney ? readMoney.subsidyCup : discounted ? null : 0,
  };
  const income = activeTrip.final_fare_cup == null ? null : driverFare(activeTrip, money);
  // Reading it is not the same as not knowing it. Once a read failed, or came back without the
  // commission or the subsidy, "Cargando…" would never end: a dash and "Reintentar", as the history,
  // Ganancias and Mis viajes. After a failure it also asks again on its own.
  const readEnded = moneyRead.failed || readMoney != null;
  const commissionUnread = money.commissionCup == null && readEnded;
  const subsidyUnread = money.subsidyCup == null && readEnded;
  const moneyUnread = commissionUnread || subsidyUnread;
  const mixed = chargedMixed(activeTrip);
  // When there is no cash to ask for, say so. With TriciCoin only once the server says what the
  // wallet paid: it can fall short and leave a part in cash (00637), and the row starts at 0 and 0.
  const paidWithTricicoin = income != null
    && (mixed ? mixed.cashCup === 0 : activeTrip.payment_method === 'tricicoin');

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
      const html = generateReceiptHTML(data, i18n.language);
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
      snapPoints={tripSummarySnapPoints({ windowH, topInset: tripSheetTopInset(insets.top), bottomInset: insets.bottom, moneyBottom: moneyBottom > 0 ? bodyTop + moneyBottom : 0 })}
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
      <TripOffShift />
      {/* Its own top counts for the sheet's height: «Fuera de línea» goes above it (TG-109). */}
      <View
        testID="trip-complete-body"
        style={{ paddingTop: 24, alignItems: 'center' }}
        onLayout={({ nativeEvent: { layout } }) => setBodyTop(Math.ceil(layout.y))}
      >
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
          {distancePart}{Math.ceil((activeTrip.actual_duration_s || 0) / 60)} min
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

        {/* TG-109: the money, with the names the offer and the trip use: the cash to collect leads
            ("Cobras en efectivo"), then the commission and what stays. It used to show the fare three
            times ("Tarifa total", the summary line and the lines) before the cash to ask for. */}
        <View
          testID="trip-complete-money"
          style={surfaceCard}
          onLayout={({ nativeEvent: { layout } }) => setMoneyBottom(Math.ceil(layout.y + layout.height))}
        >
          <DriverPaymentLine ride={activeTrip} money={money} lead="auto" part="figures" testID="trip-complete-payment" />
          {(paidByCompany || paidWithTricicoin) && (
            <Text variant="body" style={{ color: midnightEmber.map.text.primary, fontWeight: '700' }}>
              {t(paidByCompany ? 'trip.no_cash_company' : 'trip.no_cash_tricicoin')}
            </Text>
          )}
          {mixed && mixed.cashCup > 0 && (
            <Text variant="caption" style={{ color: midnightEmber.map.text.secondary }}>
              {t(activeTrip.is_split ? 'trip.wallet_portion_split' : 'trip.wallet_portion', { amount: formatCUP(mixed.walletCup) })}
            </Text>
          )}
        </View>

        {/* TG-36: how it adds up, line by line, with the words of the trip's detail and the receipts.
            Only for a fare the server charged: until then the figures above are estimates ("~"). */}
        {income && <View testID="trip-complete-lines" style={surfaceCard}>
          {driverFareRows(income, unit).map((row) => (
            <MoneyRow
              key={row.word}
              label={t(`trip.${row.word}`, row.vars)}
              // The commission in TriciCoin too: that is the balance it comes off (1 TriciCoin = 1 CUP).
              amount={row.word.startsWith('platform_commission') && unit === 'CUP'
                ? `${row.amount} ${t('trip.tc_equivalent', { tc: income.commissionCup, defaultValue: '(= {{tc}} TriciCoin)' })}`
                : row.amount}
            />
          ))}
          {income.commissionCup == null && (commissionUnread
            ? <MoneyRow label={t('trip.platform_commission')} amount="—" said={t('earnings.amount_unread')} />
            : <MoneyRow label={t('trip.platform_commission')} amount={t('common:loading')} />)}
          {(income.keepsCup != null || moneyUnread) && (
            <View style={{ borderTopWidth: 1, borderTopColor: midnightEmber.map.line.default, paddingTop: 10, marginTop: 4 }}>
              {income.keepsCup != null
                ? <MoneyRow label={t('trip.you_keep')} amount={fareAmount(income.keepsCup, unit)} strong />
                : <MoneyRow label={t('trip.you_keep')} amount="—" said={t('earnings.amount_unread')} strong />}
            </View>
          )}
          <Text variant="caption" style={{ color: midnightEmber.map.text.secondary, marginTop: 4 }}>
            {/* Always shown, not only on cash: the commission always comes off the driver's
                TriciCoin balance, whatever the payment method (confirmed with the user, 2026-05-24). */}
            {t('trip.commission_deducted', { defaultValue: 'La comisión se descuenta de tu saldo TriciCoin (1 CUP = 1 TriciCoin)' })}
          </Text>
          {moneyUnread && (
            <SubsidyUnreadNotice text={commissionUnread ? t('trip.commission_unread') : undefined} color={midnightEmber.map.text.primary} forceDark retrying={moneyRead.retrying} onRetry={moneyRead.retry} />
          )}
        </View>}

        {/* Tip received */}
        {(activeTrip.tip_amount ?? 0) > 0 && (
          <View style={surfaceCard}>
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
            >
              <Ionicons
                name="gift-outline"
                size={16}
                color={midnightEmber.map.text.primary}
              />
              <Text variant="body" style={{ flex: 1, color: midnightEmber.map.text.primary }}>
                {t('trip.tip_received', {
                  amount: fmtMoney(activeTrip.tip_amount!),
                  defaultValue: '¡Recibiste una propina de {{amount}}!',
                })}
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
