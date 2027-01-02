import React, { useState, useCallback, useEffect, useRef } from 'react';
import { View, Pressable, ScrollView, Linking, AppState, Alert, Keyboard, Platform } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { Button } from '@tricigo/ui/Button';
import { SuccessMark } from '@tricigo/ui/motion';
import { Input } from '@tricigo/ui/Input';
import { KeyboardAwareView, useAndroidKeyboardInset } from '@tricigo/ui/KeyboardAwareView';
import { useAndroidFieldReveal } from '@tricigo/ui/useAndroidKeyboardRoom';
import { onKeyboardShown, revealFocusedField, scrollToView } from '@tricigo/ui/useRevealFocusedField';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { CardCountryField, CardCountryPicker } from '@tricigo/ui/CardCountry';
import { useTranslation } from '@tricigo/i18n';
import {
  formatCUP,
  formatTRC,
  formatUSDWithCode,
  getErrorMessage,
  isValidCubanPhone,
  logger,
  computeRechargeFeeUsd,
  computeRechargeChargeUsd,
  RECHARGE_LIMITS,
  checkRechargeAmount,
  translateNetopiaError,
} from '@tricigo/utils';
import { useCardCountry } from '@tricigo/utils/cardCountry';
import { colors, cubanDark, midnightEmber, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { paymentService, isBillingCountryNeeded, isCardRegionRefusal } from '@tricigo/api/services/payment';
import { authService, walletService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useNetopiaCheckout, PaymentLoadingOverlay } from '@/components/NetopiaCheckout';
import { InPersonRecharge } from '@/components/InPersonRecharge';
import { savePendingRecharge, loadPendingRecharge, clearPendingRecharge } from '@/lib/pendingRecharge';
import { rechargeCreditCup } from '@/lib/rechargeCredit';
import { useRechargeRate } from '@/hooks/useRechargeRate';
import { coveredTrips, useRecentCommission } from '@/hooks/useRecentCommission';

// RECARGA V2: presets in USD. Driver-quota uses the same customer
// defaults (rounds 1-4). User picks NET amount; fee is additive 3%
// min $0.50; wallet credited in CUP at the FX rate of the day.
const PRESET_AMOUNTS_USD = [20, 50, 100, 200];
const MIN_RECHARGE_USD = RECHARGE_LIMITS.customer.min;
const MAX_RECHARGE_USD = RECHARGE_LIMITS.customer.max;

// Recharge runs through NETOPIA's hosted payment page inside the in-app
// NetopiaCheckout WebView (useNetopiaCheckout), routed through the VPS CONNECT
// proxy when `netopia_proxy_enabled` is on (so a reputation-flagged IP doesn't
// hit the Google Cloud Armor 403); else it falls back to
// WebBrowser.openAuthSessionAsync (the pre-existing flow). NETOPIA redirects
// back to RETURN_URL_BASE + ?intent=<id>; we poll the intent status natively.
// If iOS/Android stop honoring the universal link, swap to the custom scheme
// 'tricigo-driver://wallet'. See PROGRESS.md (2026-05-20 cutover).
const RETURN_URL_BASE = 'https://tricigo.com/app/driver/wallet';
// The page is always dark but NativeWind follows the phone, so <Text color="tertiary">
// takes the light grey (#666666, 3.4:1 here). This keeps the grey it had before TG-100:
// 7.6:1 on the page.
const DARK_PAGE_TERTIARY = colors.neutral[400];

// TG-104 R1-02 / R1-03: Screen already applies the top safe-area inset and the
// 20 pt side margin. The scroll content only adds the space above the header line
// (SCREEN_HEADER_TOP) and the bottom inset, so neither is counted twice.
const RECHARGE_CONTENT = (bottomInset: number) => ({
  paddingTop: SCREEN_HEADER_TOP,
  paddingBottom: bottomInset + 16,
});

/** A link of the notice about cards. Two of them one over the other: what each one takes of the space between does not touch. */
function NoticeLink({ text, onPress }: { text: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={onPress}
      hitSlop={{ top: 10, bottom: 10, left: 12, right: 12 }}
      style={{ marginTop: 20, alignSelf: 'flex-start' }}
    >
      <Text variant="caption" style={{ color: colors.brand.orange, fontWeight: '700', textDecorationLine: 'underline' }}>{text}</Text>
    </Pressable>
  );
}

export default function RechargeScreen() {
  const { t } = useTranslation('driver');
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  // The payment of a relative goes to the work balance only of an account whose role is driver: the
  // server picks the wallet by the role (create-*-recharge-intent). An admin who also drives would
  // get it as a passenger, so that account is sent to support. So is one whose number that page cannot
  // find (it only takes Cuban mobiles). The rest is for the server to say when they pay (the page off, its card
  // provider off, this wallet frozen), so the texts say that a relative can try, and support is always there.
  const relativesCanTry = user?.role === 'driver' && isValidCubanPhone(user.phone ?? '');
  // NETOPIA card checkout: in-app WebView routed through the VPS CONNECT proxy
  // when enabled, else falls back to the system browser. See NetopiaCheckout.
  const { present: presentNetopiaCheckout, prewarm: prewarmNetopiaProxy, checkoutElement: netopiaCheckoutElement } =
    useNetopiaCheckout(formatUSDWithCode);

  // Single source of truth: preset chips AND the input write the same state,
  // so tapping a preset fills the amount field (was two states — the preset
  // set `amount` but the input showed `customAmount`, leaving it blank).
  const [amount, setAmount] = useState('');
  // Whose payment is on its way: somebody else who signs in meanwhile can pay (TG-493).
  const [submittingFor, setSubmittingFor] = useState<string | null>(null);
  const submitting = !!user?.id && submittingFor === user.id;
  // TG-491: starts with the country of the phone the account confirmed; the card can be from another one.
  const { country: cardCountry, choose: chooseCardCountry, payment: cardCountryPayment, refused: refusedCardCountry, changed: cardCountryChanged } = useCardCountry(user?.id, authService.getConfirmedPhone, authService.onSessionChange, submitting);
  const [choosingCountry, setChoosingCountry] = useState(false);
  const [countryMissing, setCountryMissing] = useState(false);
  // The amount being typed in stays above the keyboard and the button on it. KeyboardAwareView makes the
  // list shorter, so it ends over the keyboard and nothing of it is covered (the 0 below).
  const listRef = useRef<ScrollView>(null);
  const formRef = useRef<View>(null);
  const cardCountryRef = useRef<View>(null);
  const revealField = useAndroidFieldReveal(listRef, formRef, useAndroidKeyboardInset(formRef) > 0 ? 0 : null);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    return onKeyboardShown((keyboard) => revealFocusedField(keyboard, listRef.current, formRef.current, undefined, 0));
  }, []);
  // Full-screen "redirecting to secure payment" overlay for the gap between
  // tapping Pay and the payment surface appearing (createRechargeIntent + proxy
  // prewarm) — so the form never just freezes. Hidden via present()'s onOpen.
  const [preparingFor, setPreparingFor] = useState<string | null>(null);
  const preparingPayment = !!user?.id && preparingFor === user.id;

  // RECARGA V2 PARITY: success state. After NETOPIA returns and we've
  // polled the intent to `completed`, we stay on this screen and show
  // a "Ver recibo" chip once the PDF is generated (async post-webhook,
  // ~5-10s). Mirror of the web wallet success step. It belongs to the account that paid and to that
  // payment: another one that signs in here sees the form (TG-493).
  const [paid, setSuccessView] = useState<null | {
    account: string;
    intentId: string;
    chargeUsd: number;
    tcCredited: number;
  }>(null);
  const successView = paid && paid.account === user?.id ? paid : null;
  const [paidReceipt, setSuccessReceipt] = useState<null | {
    intentId: string;
    receipt_no: string;
    pdf_storage_path: string;
  }>(null);
  const successReceipt = paidReceipt && paidReceipt.intentId === successView?.intentId ? paidReceipt : null;
  const [openingReceipt, setOpeningReceipt] = useState(false);

  // NaN-safe. `Number('')` is 0, but `Number('20.5.5')`, `Number('-')` and
  // `Number('1e')` are NaN — all reachable through a numeric keyboard (which
  // admits `.` and `-` on Android) or a paste. Every comparison against NaN
  // is false, so an unguarded NaN slipped past BOTH gates in handleRecharge
  // (`<= 0` and the MIN/MAX range check), left the pay button enabled
  // (`disabled={selectedAmount <= 0 …}`), and reached the edge function as
  // `amountUsd: NaN` — which JSON.stringify serialises to `null`.
  //
  // Collapsing invalid input to 0 fixes all of it at once: the guards return,
  // the button disables, and the fee breakdown hides. What counts as an amount is the
  // same as in the rider app and the web: "20,50" is 20.50, and "20abc" is not one.
  const typedAmount = checkRechargeAmount(amount, RECHARGE_LIMITS.customer);
  const selectedAmount = typedAmount.problem === 'too_low' || typedAmount.problem === 'too_high'
    ? Number(amount.replace(',', '.')) : typedAmount.amountUsd ?? 0;

  // TG-111: the CUP of TriciCoin each amount gives, with the rate and rounding
  // the server uses (src/lib/rechargeCredit.ts). An estimate: the server reads
  // the rate again when the payment starts. No usable rate (loading, missing,
  // stale or failed) shows no number, never a default rate.
  const rechargeRate = useRechargeRate();
  const averageCommission = useRecentCommission();
  const creditRate = rechargeRate.status === 'ready' ? rechargeRate.rate : null;
  const selectedInRange = selectedAmount >= MIN_RECHARGE_USD && selectedAmount <= MAX_RECHARGE_USD;
  const selectedCreditCup = selectedInRange ? rechargeCreditCup(selectedAmount, creditRate) : null;
  const customTripsCovered = PRESET_AMOUNTS_USD.some((preset) => amount === String(preset))
    ? null
    : coveredTrips(selectedCreditCup, averageCommission);

  // RECARGA V2 PARITY: open the just-generated PDF via signed URL.
  const openSuccessReceipt = useCallback(async () => {
    if (!successReceipt) return;
    setOpeningReceipt(true);
    try {
      const url = await walletService.getReceiptSignedUrl(successReceipt.pdf_storage_path);
      await Linking.openURL(url);
    } catch (err) {
      logger.error('driver_receipt_open_failed', { error: String(err) });
      Toast.show({
        type: 'error',
        text1: t('wallet.receipt_open_failed', { defaultValue: 'No pudimos abrir el comprobante' }),
      });
    } finally {
      setOpeningReceipt(false);
    }
  }, [successReceipt, t]);

  const resetForm = useCallback(() => {
    setSuccessView(null);
    setSuccessReceipt(null);
    setAmount('');
  }, []);

  // The button is always in view and the field that says it may not be: the form goes to it.
  const askForCountry = useCallback(() => {
    setCountryMissing(true);
    Keyboard.dismiss();
    scrollToView(listRef.current, formRef.current, cardCountryRef.current);
  }, []);

  const handleRecharge = useCallback(async () => {
    if (!user?.id || selectedAmount <= 0) return;
    if (selectedAmount < MIN_RECHARGE_USD || selectedAmount > MAX_RECHARGE_USD) {
      Toast.show({
        type: 'error',
        text1: t('wallet.invalid_amount', { defaultValue: 'Monto fuera de rango' }),
        text2: `${MIN_RECHARGE_USD}-${MAX_RECHARGE_USD} USD`,
      });
      return;
    }
    if (!cardCountryPayment) {
      askForCountry();
      return;
    }

    // Once another account signs in, nothing of this payment is theirs. The server follows it on its own.
    const isTheirs = () => useAuthStore.getState().user?.id !== user.id;
    const done = (who: string | null) => (who === user.id ? null : who);
    setSubmittingFor(user.id);
    setPreparingFor(user.id);
    try {
      // 1. Create the intent — edge function returns NETOPIA hosted page URL.
      // RECARGA V2: send the NET USD; server adds the 3% min $0.50 fee
      // and tells NETOPIA the full charge.
      // 00300: rechargeType='tricicoin' es el nombre canónico post-migración.
      // El backend acepta 'driver_quota' como alias legacy y lo rutea al
      // mismo lugar (account_type='tricicoin'), pero los clients nuevos
      // deberían mandar 'tricicoin' directamente.
      // PERF: resolve the proxy config + mint the ephemeral token IN PARALLEL
      // with the intent creation (both are slow EF round-trips) so present()
      // opens the WebView without waiting on the mint sequentially.
      const [result] = await Promise.all([
        paymentService.createRechargeIntent({
          provider: 'netopia',
          userId: user.id,
          amountUsd: selectedAmount,
          ...cardCountryPayment,
          rechargeType: 'tricicoin',
          returnUrl: RETURN_URL_BASE,
        }),
        prewarmNetopiaProxy(),
      ]);
      if (isTheirs()) return;
      if (!result.redirectUrl) {
        throw new Error(t('wallet.recharge_no_url', { defaultValue: 'El procesador no devolvió URL de pago' }));
      }

      // 2. Open the hosted page in the in-app NETOPIA checkout WebView, routed
      //    through the VPS CONNECT proxy when enabled (else it falls back to
      //    WebBrowser — the exact pre-existing behavior). Resolves when NETOPIA
      //    redirects back to RETURN_URL_BASE (or the user closes the sheet).
      const outcome = await presentNetopiaCheckout({
        account: user.id,
        url: result.redirectUrl,
        returnUrlBase: RETURN_URL_BASE,
        intentId: result.intentId,
        amountUsd: selectedAmount,
        // Drop the "redirecting to secure payment" overlay the instant the
        // checkout surface (WebView modal or browser fallback) appears.
        onOpen: () => setPreparingFor(done),
      });
      if (outcome === 'abandoned' || isTheirs()) return;

      // 3. ALWAYS poll the intent — the browser dismissal `type` is NOT
      //    a reliable success/cancel signal:
      //      - `success` happens when the universal link bounces back
      //        to the app (best case).
      //      - `cancel`/`dismiss` happens when the user closes the
      //        browser MANUALLY, which is what happens whenever the
      //        universal link to `tricigo-driver://` fails to open the
      //        app (e.g. an APK without the right intentFilters, the
      //        assetlinks.json not resolving, system-browser quirks).
      //    In both cases NETOPIA may have already processed the IPN —
      //    the `payment_intents` row in the DB is the source of truth.
      //    See plan section "Bug 4" (rol-eres-un-auditor-immutable-platypus.md).
      Toast.show({
        type: 'info',
        text1: t('wallet.processing_recharge', { defaultValue: 'Verificando tu pago…' }),
      });
      // 30×2s ≈ 60s — covers a 3-D Secure OTP-by-SMS on a slow Cuban link.
      const final = await paymentService.pollIntentStatus(result.intentId, 30, 2000);
      if (isTheirs()) return;
      if (final.status === 'completed') {
        void clearPendingRecharge();
        // RECARGA V2 PARITY: surface a success view with USD + TC and a
        // "Ver recibo" chip. The PDF is generated async post-webhook, so
        // we poll wallet_receipts for ~12s (6 attempts × 2s). If it
        // doesn't land in time, the driver can still download it later
        // from wallet/index.tsx (we cached the receipts map there).
        setSuccessView({
          account: user.id,
          intentId: result.intentId,
          chargeUsd: result.chargeUsd,
          tcCredited: result.amountCupCredited,
        });
        setAmount('');  // paid: the form that another account would see starts empty
        Toast.show({
          type: 'success',
          text1: t('wallet.recharge_success', { defaultValue: '¡Recarga exitosa!' }),
          text2: `${formatUSDWithCode(selectedAmount)} → +${result.amountCupCredited.toLocaleString('es-CU')} TriciCoin`,
        });

        // Fire-and-forget receipt poll. Stops as soon as the PDF row appears.
        void (async () => {
          for (let i = 0; i < 6; i++) {
            await new Promise((r) => setTimeout(r, 2000));
            try {
              const receipts = await walletService.getReceipts(user.id, 5);
              if (isTheirs()) return;
              const found = receipts.find(
                (r) => r.payment_intent_id === result.intentId && r.pdf_storage_path,
              );
              if (found?.pdf_storage_path) {
                setSuccessReceipt({
                  intentId: result.intentId,
                  receipt_no: found.receipt_no,
                  pdf_storage_path: found.pdf_storage_path,
                });
                return;
              }
            } catch {
              /* Non-fatal: chip just won't appear; user can download from history. */
            }
          }
        })();
      } else if (final.status === 'failed') {
        void clearPendingRecharge();
        // Translate NETOPIA's English raw message (e.g. "Invalid CVV")
        // into Spanish copy that always tells the user their card was
        // NOT charged. See packages/utils/src/netopia-errors.ts.
        Toast.show({
          type: 'error',
          text1: t('wallet.recharge_failed', { defaultValue: 'El pago no se completó' }),
          text2: translateNetopiaError(final.error_message),
        });
      } else {
        // status='pending' / 'created' / 'processing' — webhook still in
        // flight (or user closed the browser before paying). Persist the
        // intentId so focus/app-resume can recover it (Track 2a); push also
        // covers the eventual outcome. Show a soft "verifying" message.
        void savePendingRecharge(result.intentId);
        Toast.show({
          type: 'info',
          text1: t('wallet.recharge_pending', { defaultValue: 'Verificando tu pago…' }),
          text2: t('wallet.recharge_pending_hint', {
            defaultValue: 'Te avisaremos por notificación cuando termine.',
          }),
        });
      }
    } catch (err) {
      // The country on the form is not the one of the phone any more: it shows it, or asks for it.
      if (isBillingCountryNeeded(err)) {
        if (isTheirs()) return;
        refusedCardCountry(err.country);
        askForCountry();
        return;
      }
      logger.error('netopia_driver_recharge_failed', { error: String(err) });
      if (isTheirs()) return;
      // A card paid from Cuba: the function's own text is English, and a toast shows one line,
      // so the reason and where a relative can pay go in a dialog, as in the rider app.
      if (isCardRegionRefusal(err)) {
        Alert.alert(t('wallet.recharge_failed'), relativesCanTry
          ? t('common:wallet.recharge_error_region_driver') : t('common:wallet.recharge_error_region_support'));
      } else {
        Toast.show({ type: 'error', text1: getErrorMessage(err) });
      }
    } finally {
      setPreparingFor(done);
      setSubmittingFor(done);
    }
  }, [user?.id, selectedAmount, cardCountryPayment, refusedCardCountry, askForCountry, relativesCanTry, t]);

  // Track 2a: recover a recharge whose "Verificando…" poll was cut short by the
  // driver leaving the app. On mount + app-resume, re-check the persisted
  // pending intent ONCE and surface the settled result via toast.
  const recoveringRef = useRef(false);
  const recoverPendingRecharge = useCallback(async () => {
    if (recoveringRef.current) return;
    const intentId = await loadPendingRecharge();
    if (!intentId) return;
    recoveringRef.current = true;
    try {
      const intent = await paymentService.getPaymentIntent(intentId);
      if (intent?.status === 'completed') {
        await clearPendingRecharge();
        Toast.show({
          type: 'success',
          text1: t('wallet.recharge_success', { defaultValue: '¡Recarga exitosa!' }),
          text2: `+${(intent.amount_cup ?? 0).toLocaleString('es-CU')} TriciCoin`,
        });
      } else if (intent?.status === 'failed') {
        await clearPendingRecharge();
        Toast.show({
          type: 'error',
          text1: t('wallet.recharge_failed', { defaultValue: 'El pago no se completó' }),
          text2: translateNetopiaError(intent.error_message),
        });
      } else if (intent?.status === 'refunded') {
        await clearPendingRecharge();
      }
    } catch {
      /* keep the pending marker for the next attempt */
    } finally {
      recoveringRef.current = false;
    }
  }, [t]);

  useEffect(() => {
    void recoverPendingRecharge();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void recoverPendingRecharge();
    });
    return () => sub.remove();
  }, [recoverPendingRecharge]);

  // RECARGA V2 PARITY: render the success view once the intent settles.
  // The form is hidden until the driver explicitly resets to recargar
  // again or navigates back to the wallet list.
  if (successView) {
    return (
      <Screen bg="dark" statusBarStyle="light-content" edges={SCREEN_EDGES_NO_BOTTOM}>
        <ScrollView
          contentContainerStyle={RECHARGE_CONTENT(insets.bottom)}
        >
          {/* Header */}
          <ScreenHeader
            title={t('wallet.recharge', { defaultValue: 'Recargar' })}
            onBack={() => router.back()}
            backLabel={t('common.back', { defaultValue: 'Volver' })}
            light
          />

          {/* Success card */}
          <View
            style={{
              backgroundColor: cubanDark.bg.elev1,
              borderRadius: 16,
              padding: 24,
              alignItems: 'center',
              marginTop: 24,
            }}
          >
            <SuccessMark style={{ marginBottom: 16 }} />
            <Text variant="h3" color="inverse" style={{ marginBottom: 8 }}>
              {t('wallet.recharge_success', { defaultValue: '¡Recarga exitosa!' })}
            </Text>
            <Text variant="body" color="secondary" style={{ color: midnightEmber.map.text.secondary, textAlign: 'center', marginBottom: 4 }}>
              {formatUSDWithCode(successView.chargeUsd)}
            </Text>
            <Text
              variant="metric"
              style={{ color: colors.brand.orange, marginBottom: 4 }}
            >
              +{formatTRC(successView.tcCredited)}
            </Text>
            <Text variant="caption" color="tertiary" style={{ color: DARK_PAGE_TERTIARY, textAlign: 'center' }}>
              {t('wallet.recharge_success_hint', {
                defaultValue: 'Tu saldo TriciCoin se actualizó.',
              })}
            </Text>
          </View>

          {/* Receipt chip — appears once the PDF is ready (5-10s post-webhook) */}
          {successReceipt ? (
            <Pressable
              onPress={openSuccessReceipt}
              disabled={openingReceipt}
              style={({ pressed }) => [
                {
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  paddingVertical: 14,
                  paddingHorizontal: 20,
                  backgroundColor: 'rgba(249,115,22,0.12)',
                  borderWidth: 1,
                  borderColor: 'rgba(249,115,22,0.35)',
                  borderRadius: 12,
                  marginTop: 16,
                },
                pressed && { opacity: 0.7 },
              ]}
              accessibilityRole="button"
              accessibilityLabel={t('wallet.download_receipt_aria', {
                defaultValue: 'Descargar comprobante {{no}}',
                no: successReceipt.receipt_no,
              })}
            >
              <Ionicons name="document-text-outline" size={18} color={colors.brand.orange} />
              <Text variant="body" style={{ color: colors.brand.orange, fontWeight: '600' }}>
                {openingReceipt
                  ? t('wallet.opening_receipt', { defaultValue: 'Abriendo…' })
                  : t('wallet.view_receipt', { defaultValue: 'Ver recibo' })}{' '}
                {successReceipt.receipt_no}
              </Text>
            </Pressable>
          ) : (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                paddingVertical: 14,
                marginTop: 16,
              }}
            >
              <Text variant="caption" color="tertiary" style={{ color: DARK_PAGE_TERTIARY }}>
                {t('wallet.receipt_generating', {
                  defaultValue: 'Generando comprobante PDF…',
                })}
              </Text>
            </View>
          )}

          <Button
            title={t('wallet.recharge_another', { defaultValue: 'Hacer otra recarga' })}
            onPress={resetForm}
            variant="ghost"
            forceDark
            size="lg"
            fullWidth
            className="mt-4"
          />
          <Button
            title={t('common.back_to_wallet', { defaultValue: 'Volver a mi cuenta' })}
            onPress={() => router.back()}
            size="lg"
            fullWidth
            className="mt-2"
          />
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen bg="dark" statusBarStyle="light-content">
      {netopiaCheckoutElement}
      <PaymentLoadingOverlay
        visible={preparingPayment}
        title={t('wallet.redirecting_secure', { defaultValue: 'Redirigiendo a pago seguro…' })}
        subtitle={t('wallet.redirecting_secure_hint', {
          defaultValue: 'Esto puede tardar unos segundos. No cierres la app.',
        })}
      />
      {/* "Pagar con tarjeta" stays in view under the form, above the keyboard too. */}
      <KeyboardAwareView>
      <ScrollView
        ref={listRef}
        testID="recharge-form"
        // The button is under the list, and the Screen keeps both over the system bar: no inset here.
        contentContainerStyle={RECHARGE_CONTENT(0)}
        keyboardShouldPersistTaps="handled"
        onFocus={revealField}
      >
        <View ref={formRef} collapsable={false}>
        {/* Header */}
        <ScreenHeader
          title={t('wallet.recharge', { defaultValue: 'Recargar' })}
          onBack={() => router.back()}
          backLabel={t('common.back', { defaultValue: 'Volver' })}
          light
        />

        <Text variant="body" color="secondary" className="mb-6" style={{ color: midnightEmber.map.text.secondary }}>
          {t('wallet.recharge_desc', { defaultValue: 'Selecciona o ingresa el monto que deseas recargar.' })}
        </Text>

        {/* Preset amounts (USD) */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 24 }}>
          {PRESET_AMOUNTS_USD.map((preset) => {
            const isSelected = amount === String(preset);
            const presetLabel = formatUSDWithCode(preset, { omitWholeDecimals: true });
            const presetCreditCup = rechargeCreditCup(preset, creditRate);
            const tripsCovered = coveredTrips(presetCreditCup, averageCommission);
            const coverageLabel = tripsCovered == null ? undefined : t('wallet.recharge_coverage_trips', { count: tripsCovered });
            return (
              <Pressable
                key={preset}
                onPress={() => setAmount(String(preset))}
                // A plain object: from a style function iOS dropped it and the
                // amounts lost their boxes (TG-150).
                style={{ flex: 1, minWidth: '45%' }}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                accessibilityHint={coverageLabel}
                accessibilityLabel={
                  presetCreditCup != null
                    ? t('wallet.recharge_preset_a11y', {
                        defaultValue: '{{usd}}, recibes aprox. {{cup}}',
                        usd: presetLabel,
                        cup: formatCUP(presetCreditCup),
                      })
                    : presetLabel
                }
              >
                {({ pressed }) => (
                  <View
                    style={{
                      alignItems: 'center',
                      justifyContent: 'center',
                      paddingVertical: 16,
                      backgroundColor: isSelected ? 'rgba(249,115,22,0.15)' : cubanDark.bg.elev1,
                      borderWidth: isSelected ? 2 : 1.5,
                      borderColor: isSelected ? colors.brand.orange : 'rgba(255,255,255,0.15)',
                      borderRadius: 16,
                      minHeight: 60,
                      paddingHorizontal: 8,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    }}
                  >
                    <Text
                      variant="metric"
                      // One line: at 200 % text «100 USD» broke in two against the border.
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={{ color: isSelected ? colors.brand.orange : '#fff' }}
                    >
                      {presetLabel}
                    </Text>
                    {presetCreditCup != null && (
                      <Text
                        variant="caption"
                        style={{
                          color: isSelected ? colors.brand.orange : midnightEmber.map.text.secondary,
                          marginTop: 2,
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        ≈ {formatCUP(presetCreditCup)}
                      </Text>
                    )}
                    {coverageLabel && (
                      <Text variant="caption" style={{ color: isSelected ? colors.brand.orange : midnightEmber.map.text.secondary, marginTop: 2 }}>
                        {coverageLabel}
                      </Text>
                    )}
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
        {/* elTOQUE's terms ask to be named: once, under the first amounts its rate gives (TG-489). */}
        {rechargeRate.status === 'ready' && rechargeRate.fromElToque && (
          <Text variant="caption" style={{ color: DARK_PAGE_TERTIARY, marginTop: -12, marginBottom: 24 }}>
            {t('common:wallet.rate_source', { defaultValue: 'Tasa informal de elTOQUE' })}
          </Text>
        )}

        {/* Custom amount (USD) */}
        <Text variant="bodySmall" color="secondary" className="mb-2" style={{ color: midnightEmber.map.text.secondary }}>
          {t('wallet.or_custom', { defaultValue: 'O ingresa un monto personalizado:' })}
        </Text>
        <Input
          label={t('wallet.custom_amount_usd', { defaultValue: 'Monto personalizado (USD)' })}
          placeholder="0"
          value={amount}
          onChangeText={setAmount}
          keyboardType="numeric"
          variant="dark"
        />

        {/* Charge breakdown (additive fee) */}
        {selectedAmount > 0 && (() => {
          const fee = computeRechargeFeeUsd(selectedAmount);
          const charge = computeRechargeChargeUsd(selectedAmount);
          return (
            <View style={{ backgroundColor: cubanDark.bg.elev1, borderRadius: 12, padding: 12, marginTop: 12 }}>
              <Text variant="caption" color="secondary" style={{ color: midnightEmber.map.text.secondary }}>
                {t('wallet.recharge_charge_note', {
                  defaultValue: 'Pagarás {{charge}} (incluye {{fee}} de comisión de servicio)',
                  charge: formatUSDWithCode(charge),
                  fee: formatUSDWithCode(fee),
                })}
              </Text>
              {selectedCreditCup != null && creditRate != null && (
                <>
                  <Text variant="bodySmall" style={{ color: colors.brand.orange, fontWeight: '600', marginTop: 6 }}>
                    {t('wallet.recharge_credit_estimate', {
                      defaultValue: 'Recibes aprox. {{cup}} en TriciCoin',
                      cup: formatCUP(selectedCreditCup),
                    })}
                  </Text>
                  {customTripsCovered != null && (
                    <Text variant="caption" style={{ color: DARK_PAGE_TERTIARY, marginTop: 2 }}>
                      {t('wallet.recharge_coverage_trips', { count: customTripsCovered })}
                    </Text>
                  )}
                  <Text variant="caption" color="tertiary" style={{ marginTop: 2, color: DARK_PAGE_TERTIARY }}>
                    {t('wallet.recharge_credit_rate_note', {
                      defaultValue:
                        'Aproximado, con la tasa de ahora: 1 USD = {{rate}} CUP. El monto exacto se fija al iniciar el pago.',
                      rate: creditRate.toLocaleString('es-CU', { maximumFractionDigits: 2 }),
                    })}
                  </Text>
                </>
              )}
            </View>
          );
        })()}

        <View ref={cardCountryRef} testID="recharge-country" collapsable={false} style={{ marginTop: 16 }}>
          <CardCountryField
            variant="dark"
            value={cardCountry}
            onPress={() => setChoosingCountry(true)}
            disabled={submitting}
            error={!countryMissing ? null : !cardCountry ? t('common:wallet.card_country_required') : cardCountryChanged ? t('common:wallet.card_country_changed') : null}
          />
        </View>

        {/* The payment functions refuse a card paid from Cuba (cf-ipcountry): say so before
            "Pagar con tarjeta", not after it. A relative's payment credits this same balance. */}
        <View style={{ backgroundColor: cubanDark.bg.elev1, borderRadius: 12, padding: 12, marginTop: 12 }}>
          <Text variant="caption" style={{ color: midnightEmber.map.text.secondary }}>
            {relativesCanTry ? t('common:wallet.recharge_cuba_notice_driver') : t('common:wallet.recharge_cuba_notice_support')}
          </Text>
          {relativesCanTry && (
            <NoticeLink
              text={t('common:wallet.recharge_cuba_link')}
              // Without a browser the address stays in the notice, to open it by hand.
              onPress={() => {
                Linking.openURL('https://tricigo.com/recargar').catch(() => {
                  Toast.show({ type: 'error', text1: t('common:wallet.recharge_page_open_failed'), visibilityTime: 6000 });
                });
              }}
            />
          )}
          <InPersonRecharge
            message={t('common:wallet.recharge_in_person_message_driver')}
            textStyle={{ color: midnightEmber.map.text.secondary, marginTop: 16 }}
            linkStyle={{ color: colors.brand.orange, fontWeight: '700', textDecorationLine: 'underline' }}
          />
        </View>

        {/* Closed-loop notice — recharge credits pay platform commissions only */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 8,
            backgroundColor: 'rgba(249,115,22,0.08)',
            borderWidth: 1,
            borderColor: 'rgba(249,115,22,0.25)',
            borderRadius: 12,
            padding: 12,
            marginTop: 12,
          }}
        >
          <Ionicons name="information-circle-outline" size={18} color={colors.brand.orange} />
          <Text variant="caption" color="secondary" style={{ color: midnightEmber.map.text.secondary, flex: 1 }}>
            {t('wallet.recharge_non_refundable', {
              defaultValue: 'Estos TriciCoin no son reembolsables y solo sirven para pagar comisiones de la plataforma.',
            })}
          </Text>
        </View>

        <Text variant="caption" color="tertiary" className="mt-3 text-center" style={{ color: DARK_PAGE_TERTIARY }}>
          {t('wallet.recharge_inapp_hint', {
            defaultValue: 'Pagas de forma segura sin salir de la app.',
          })}
        </Text>
        </View>
      </ScrollView>
      <View testID="recharge-footer" className="border-t border-white/[0.12] pt-3 pb-3" style={{ marginHorizontal: -SCREEN_GUTTER, paddingHorizontal: SCREEN_GUTTER }}>
        <Button
          title={t('wallet.pay_with_card', { defaultValue: 'Pagar con tarjeta' })}
          onPress={handleRecharge}
          disabled={selectedAmount <= 0 || submitting || !user?.id}
          loading={submitting}
          size="lg"
          fullWidth
          forceDark
        />
      </View>
      </KeyboardAwareView>
      <BottomSheet avoidKeyboard visible={choosingCountry} onClose={() => setChoosingCountry(false)} panelColor={cubanDark.bg.elev2}>
        <CardCountryPicker
          variant="dark"
          value={cardCountry}
          onChoose={(code) => { chooseCardCountry(code); setCountryMissing(false); setChoosingCountry(false); }}
          onCancel={() => setChoosingCountry(false)}
        />
      </BottomSheet>
    </Screen>
  );
}
