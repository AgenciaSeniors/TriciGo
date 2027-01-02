'use client';

import { useState, useEffect, useRef, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { walletService, exchangeRateService, paymentService, isBillingCountryNeeded, isCardRegionRefusal, isRechargeShortfallNotShown } from '@tricigo/api';
import {
  formatTriciCoin,
  formatTriciCoinNumber,
  formatCUP,
  formatUSD,
  walletUsdBreakdown,
  isUsableUsdCupRate,
  useWalletExchangeRate,
  getRelativeDay,
  movementNote,
  MOVEMENT_NOTE_LINES,
  formatTime,
  checkRechargeAmount,
  computeRechargeFeeUsd,
  computeRechargeChargeUsd,
  splitRechargeCup,
  RECHARGE_FEE_MIN_USD,
  RECHARGE_FEE_PCT,
  RECHARGE_LIMITS,
  translateNetopiaError,
} from '@tricigo/utils';
import { useWalletRideLinks, walletRideId, walletRideFare } from '@tricigo/utils/walletRideLinks';
import { useTranslation } from '@tricigo/i18n/web';
import type { WalletMovement, WalletMovementFilter } from '@tricigo/types';
import { WebSkeletonList } from '@/components/WebSkeleton';
import { InPersonRecharge } from '@/components/InPersonRecharge';
import { WebEmptyState } from '@/components/WebEmptyState';
import { RateSource } from '@/components/RateSource';
import { RechargePending } from '@/components/RechargePending';
import { CardCountrySelect, useAccountCardCountry } from '@/components/CardCountrySelect';
import { FormField } from '@/components/FormField';
import { useRechargeResult } from '@/hooks/useRechargeResult';
import { redirectToLogin } from '@/lib/loginReturn';
import { useSessionUserId } from '@/lib/useSessionUserId';
import { useWebWallet } from './useWebWallet';

// Minimal `t` signature so the module-scope helpers below can take the
// translator without depending on the full i18n types.
type TFn = (key: string, options?: Record<string, unknown>) => string;

// Filter tabs of the history, in screen order. The server filters (00778), so a
// tab shows every movement of its kind and not only the ones already loaded.
// Labels are resolved via `t` inside the component.
const FILTER_TAB_KEYS: WalletMovementFilter[] = ['all', 'recharges', 'rides', 'gifts', 'bonuses', 'adjustments'];

// Label of a movement: its kind, as the server classifies it, and its direction
// (a gift is one transaction for both people). `t` is passed in so this stays a
// module-scope helper (no `t` call at module load).
function movementLabel(movement: Pick<WalletMovement, 'kind' | 'net_amount'>, t: TFn): string {
  const isCredit = movement.net_amount > 0;
  switch (movement.kind) {
    case 'recharge': return t('wallet.tx_recharge', { defaultValue: 'Recarga' });
    case 'recharge_recovery': return t('common:wallet.txn_recharge_recovery', { defaultValue: 'Descuento por una recarga devuelta' });
    case 'ride': return isCredit
      ? t('wallet.tx_ride_in', { defaultValue: 'Ingreso por viaje' })
      : t('wallet.tx_ride_out', { defaultValue: 'Pago de viaje' });
    case 'commission': return t('wallet.tx_commission', { defaultValue: 'Comisión' });
    case 'gift': return isCredit
      ? t('wallet.tx_gift_in', { defaultValue: 'Regalo recibido' })
      : t('wallet.tx_gift_out', { defaultValue: 'Regalo enviado' });
    case 'tip': return isCredit
      ? t('wallet.tx_tip_in', { defaultValue: 'Propina recibida' })
      : t('wallet.tx_tip_out', { defaultValue: 'Propina enviada' });
    case 'penalty': return t('wallet.tx_penalty', { defaultValue: 'Penalización por cancelación' });
    case 'bonus': return t('wallet.tx_bonus', { defaultValue: 'Crédito promocional' });
    case 'refund': return t('wallet.tx_refund', { defaultValue: 'Reembolso' });
    case 'insurance': return t('wallet.tx_insurance', { defaultValue: 'Seguro de viaje' });
    case 'fx': return t('wallet.tx_fx', { defaultValue: 'Ajuste por tipo de cambio' });
    case 'gift_reversal': return t('wallet.tx_gift_reversal', { defaultValue: 'Regalo revertido' });
    case 'transfer': return isCredit
      ? t('wallet.tx_transfer_in', { defaultValue: 'Transferencia recibida' })
      : t('wallet.tx_transfer_out', { defaultValue: 'Transferencia enviada' });
    case 'adjustment': return t('wallet.tx_adjustment', { defaultValue: 'Ajuste' });
    default: return t('wallet.tx_other', { defaultValue: 'Movimiento' });
  }
}

// A row of the history. With large text the amount goes under the words: beside
// them it left no room to read them.
const ROW_STYLE: CSSProperties = { flexWrap: 'wrap', gap: '0.25rem 0.5rem' };
const ROW_TEXT_STYLE: CSSProperties = { display: 'flex', alignItems: 'center', flex: '1 1 8rem', minWidth: 'min(8rem, 100%)' };
// The note of a gift, whole, or the text stored with the movement, cut at a few lines. Plain text that a
// person may have written, so a long word breaks.
const ROW_GIFT_NOTE_STYLE: CSSProperties = { fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0, overflowWrap: 'anywhere' };
const ROW_NOTE_STYLE: CSSProperties = {
  ...ROW_GIFT_NOTE_STYLE, display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: MOVEMENT_NOTE_LINES, overflow: 'hidden',
};
// It goes under the title and the amount, as wide as the row, with the title's margin: beside the amount
// it was cut sooner.
const ROW_WHOLE_LINE_STYLE: CSSProperties = { flex: '1 0 100%', minWidth: 0, paddingLeft: 'calc(8px + 0.75rem)' };
const ROW_AMOUNT_STYLE: CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.5rem', marginLeft: 'auto', textAlign: 'right' };

// Label for a filter tab (i18n). Module-scope helper takes `t`.
function filterTabLabel(key: WalletMovementFilter, t: TFn): string {
  switch (key) {
    case 'recharges': return t('wallet.filter_recharge', { defaultValue: 'Recargas' });
    case 'rides': return t('wallet.filter_rides', { defaultValue: 'Viajes' });
    case 'gifts': return t('wallet.filter_gifts', { defaultValue: 'Regalos' });
    case 'bonuses': return t('wallet.filter_bonus', { defaultValue: 'Bonos' });
    case 'adjustments': return t('wallet.filter_adjustment', { defaultValue: 'Ajustes' });
    case 'all':
    default: return t('wallet.filter_all', { defaultValue: 'Todos' });
  }
}

// ── Quick amount buttons (USD) — RECARGA V2 ──
// Customer presets. Corporate gets a richer set when a corporate
// account context is detected; that branch is wired below.
const QUICK_AMOUNTS_CUSTOMER = [20, 50, 100, 200];
const QUICK_AMOUNTS_CORPORATE = [100, 250, 500, 1000];
const MIN_RECHARGE_USD_CORPORATE = RECHARGE_LIMITS.corporate.min;
const MAX_RECHARGE_USD_CORPORATE = RECHARGE_LIMITS.corporate.max;

// ── Phase B6: basic device fingerprint ──
// A dependency-free SHA-256 hash of stable browser signals, recorded
// with the payment intent for fraud analysis and chargeback evidence.
// Fail-open: returns undefined if anything is unavailable.
async function computeDeviceFingerprint(): Promise<string | undefined> {
  try {
    if (typeof navigator === 'undefined' || typeof crypto === 'undefined' || !crypto.subtle) {
      return undefined;
    }
    const signals = [
      navigator.userAgent,
      navigator.language,
      `${screen.width}x${screen.height}x${screen.colorDepth}`,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      navigator.platform ?? '',
      String(navigator.hardwareConcurrency ?? ''),
    ].join('|');
    const bytes = new TextEncoder().encode(signals);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return undefined;
  }
}

/** The wallet of the account signed in now. Another account gets a page of its own, from nothing. */
export default function WalletPage() {
  const { t } = useTranslation('web');
  const router = useRouter();
  const { userId, loading } = useSessionUserId();

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center', color: 'var(--text-tertiary)' }}>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '0.5rem' }}>
            Trici<span style={{ color: 'var(--primary-text)' }}>Go</span>
          </div>
          <p style={{ fontSize: '0.875rem' }}>{t('wallet.loading', { defaultValue: 'Cargando...' })}</p>
        </div>
      </div>
    );
  }
  if (!userId) {
    redirectToLogin(router);
    return null;
  }
  return <WalletView key={userId} userId={userId} />;
}

function WalletView({ userId }: { userId: string }) {
  const { t } = useTranslation('web');

  // ── Wallet state ──
  const [exchangeRate, refreshUsdRate, rateFromElToque] = useWalletExchangeRate(userId, exchangeRateService.getConfirmedRate);
  const wallet = useWebWallet(userId, refreshUsdRate);
  const { balance, accountId, history, month, provider: providerConfig, reload: reloadWallet } = wallet;

  // Wallet v2 migration banner (one-time, dismissible — parity con WalletMigrationBanner).
  const [migrationDismissed, setMigrationDismissed] = useState(true);
  useEffect(() => {
    setMigrationDismissed(localStorage.getItem('tricigo_wallet_migration_ack') === '1');
  }, []);

  // Receipt readiness after a recharge (poll the PDF generation, 6×2s).
  const [receiptReady, setReceiptReady] = useState(false);

  const linkedRides = useWalletRideLinks(accountId ? `${userId}:${accountId}` : null, history.items, walletService.getTransactionRides);

  // ── NETOPIA recharge state ──
  // The flow: user picks an amount → we call the edge function →
  // it returns a `redirectUrl` to the NETOPIA hosted payment page →
  // we `window.location.href` there. After settlement, NETOPIA
  // redirects back to /wallet?intent=<id>; we poll for `completed`.
  const [rechargeAmount, setRechargeAmount] = useState('');
  const [rechargeStep, setRechargeStep] = useState<'amount' | 'redirecting' | 'success' | 'failed'>('amount');
  const [rechargeError, setRechargeError] = useState<string | null>(null);
  const [rechargeLoading, setRechargeLoading] = useState(false);
  const card = useAccountCardCountry(userId, rechargeLoading);
  const [countryMissing, setCountryMissing] = useState(false);
  // TriciCoin that come out of the next recharge, to cover one that was returned after it was spent (TG-493).
  // Read each time the form shows: a recharge may just have covered them.
  const [shortfall, setShortfall] = useState(0);
  const [shortfallAsked, setShortfallAsked] = useState(false);
  // Counts the readings: only the last one is shown, and none after an answer of the server that says it.
  const shortfallRead = useRef(0);
  // The rate of the last answer of the server, if the one read here was another or could not be read.
  const [quotedRate, setQuotedRate] = useState<number | null>(null);
  // Another account gets a page of its own: what the server answers to a payment that this one asked for is not theirs.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  useEffect(() => {
    if (!userId || rechargeStep !== 'amount') return;
    const read = ++shortfallRead.current;
    setShortfallAsked(false);
    setQuotedRate(null);
    void paymentService.getRechargeShortfall().then((cup) => { if (read === shortfallRead.current && cup !== null) setShortfall(cup); });
    return () => { shortfallRead.current++; };
  }, [userId, rechargeStep]);
  // RECARGA V2: track the just-completed intent so the success step can
  // surface a "Ver recibo" chip linking to /wallet/receipts. The PDF
  // EF runs async after the webhook so the file may not be ready the
  // very second the user lands on success — the receipts page handles
  // the "in process" state gracefully.
  const [successIntentId, setSuccessIntentId] = useState<string | null>(null);
  // Whether the intent actually reached `completed`, or the poll simply ran
  // out while it was still in flight. Both land on the `success` step — the
  // payment is very likely fine and the user should get the receipt link
  // either way — but only the settled case may claim the balance moved.
  const usd = balance && isUsableUsdCupRate(exchangeRate)
    ? walletUsdBreakdown({
      balanceCup: balance.available, usdCupRate: exchangeRate,
      anchorUsdCents: balance.anchorUsdCents, unbackedCup: balance.unbackedCup,
    })
    : null;
  // Nothing is said of a value that rounds to $0.00 (TG-122).
  const balanceUsdLine = usd && usd.equivalentUsd >= 0.005 && `≈ ${formatUSD(usd.equivalentUsd)} USD${
    usd.allProtected
      ? ` · ${t('wallet.usd_protected_all', { defaultValue: 'con valor protegido' })}`
      : usd.protectedUsd != null
        ? ` · ${t('wallet.usd_protected_part', { amount: formatUSD(usd.protectedUsd), defaultValue: '{{amount}} con valor protegido' })}`
        : ''
  }`;

  // ── Back from the provider: /wallet?intent=<id> ──
  // useRechargeResult asks the server and keeps asking after a decline, because
  // the paid notice can come later. The id stays in the URL until the payment is
  // credited or refunded, so a reload asks again. A payment of another account
  // (its link, or somebody else signing in here) is forgotten. While whose it is
  // is not known, or cannot be read, the page says only that: no result, no
  // reference and no other payment, as /profile/corporate.
  // Read before the first draw, so that the form to pay is not drawn meanwhile. This view is
  // mounted only with the session read, in the browser; without one, the login comes back here.
  const [returnIntent, setReturnIntent] = useState(() => {
    const intentId = new URLSearchParams(window.location.search).get('intent');
    // Legacy success/cancel params from previous integrations: ignore.
    return !intentId || intentId === 'success' || intentId === 'cancel' ? '' : intentId;
  });
  const recharge = useRechargeResult(returnIntent, userId);
  const returnResult = recharge.result;
  const ownerUnknown = !!returnIntent && recharge.owned !== 'yes';
  const [askingOwner, setAskingOwner] = useState(false);
  async function askOwner() {
    setAskingOwner(true);
    await recharge.askOwner();
    setAskingOwner(false);
  }

  useEffect(() => {
    if (!returnIntent) return;
    if (recharge.foreign) {
      handleRechargeReset();
      return;
    }
    let cancelled = false;

    if (returnResult === 'credited') {
      window.history.replaceState({}, '', '/wallet');
      setSuccessIntentId(returnIntent);
      setReceiptReady(false);
      setRechargeError(null);
      setRechargeStep('success');
      // The new credit has to show, also after a first read that failed.
      reloadWallet({ credited: true });
      // Poll for the receipt PDF (generated async post-webhook), 6×2s. Mirrors
      // the mobile wallet's post-recharge receipt poll.
      void (async () => {
        for (let i = 0; i < 6; i++) {
          if (cancelled) return;
          try {
            const receipts = await walletService.getReceipts(userId);
            const r = receipts.find((x) => x.payment_intent_id === returnIntent);
            if (r?.pdf_generated_at) { if (!cancelled) setReceiptReady(true); return; }
          } catch { /* ignore */ }
          await new Promise((res) => setTimeout(res, 2000));
        }
      })();
    } else if (returnResult === 'refunded') {
      window.history.replaceState({}, '', '/wallet');
      setRechargeError(t('wallet.refunded_desc'));
      setRechargeStep('failed');
    } else if (returnResult === 'closed' || returnResult === 'canceled') {
      setRechargeError(t(`recharge.${returnResult}`));
      setRechargeStep('failed');
    } else if (returnResult === 'declined') {
      setRechargeError(t('wallet.failed_short', { defaultValue: 'El pago no pudo ser procesado' }));
      setRechargeStep('failed');
      paymentService.getPaymentIntent(returnIntent)
        .then((intent) => { if (!cancelled && intent?.error_message) setRechargeError(translateNetopiaError(intent.error_message)); })
        .catch(() => {});
    } else {
      // processing, confirming or unconfirmed: not a result yet, whatever the reason. Set also
      // before knowing whose it is, so that the form to pay is not drawn in between.
      setRechargeStep('success');
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- neither t nor the account (one per mount) is a reason to ask again
  }, [returnIntent, returnResult, recharge.foreign]);
  const rechargeSettled = returnResult === 'credited';

  // ── A gift opened from its notification: /wallet?gift=<transfer id> ──
  // The history moves on (the daily exchange rate adjustment adds rows), and the
  // gift of a driver goes to the driver's wallet, which is not the one below.
  const [openedGift, setOpenedGift] = useState<WalletMovement | null>(null);
  const openedGiftNote = openedGift && movementNote(openedGift, t('wallet.gift_opened_title'));
  useEffect(() => {
    const transferId = new URLSearchParams(window.location.search).get('gift');
    if (!transferId) return;
    let cancelled = false;
    walletService.getGiftMovement(transferId)
      .then((movement) => { if (!cancelled) setOpenedGift(movement); })
      .catch((err) => console.error('Failed to load the gift:', err));
    return () => { cancelled = true; };
  }, []);

  // "Ir a recargar" in /wallet/receipts links to #wallet-recharge, which does
  // not exist yet when the browser looks for it (the page waits for the session
  // and the balance).
  const scrolledToRechargeRef = useRef(false);
  useEffect(() => {
    if (wallet.loading || scrolledToRechargeRef.current) return;
    if (window.location.hash !== '#wallet-recharge') return;
    scrolledToRechargeRef.current = true;
    document.getElementById('wallet-recharge')?.scrollIntoView({ block: 'start' });
  }, [wallet.loading]);

  // ── Start NETOPIA recharge: create intent, then redirect to hosted page ──
  // RECARGA V2: user picks NET USD; the server adds a 3% min $0.50 fee
  // and tells NETOPIA the full charge (amountUsd + feeUsd).
  async function handleStartRecharge() {
    if (!providerConfig) return;
    if (amountUsd === null) {
      showAmountProblem();
      return;
    }
    // TG-491: NETOPIA is told the country of the card, and nobody makes it up.
    if (!card.payment) {
      askForCountry();
      return;
    }

    setRechargeLoading(true);
    setRechargeError(null);
    setCountryMissing(false);
    try {
      const deviceFingerprint = await computeDeviceFingerprint();
      const result = await paymentService.createRechargeIntent({
        provider: providerConfig.provider,
        userId,
        amountUsd,
        ...card.payment,
        deviceFingerprint,
        shortfall: split ? { owedCup: shortfall, coversCup: split.covers, arrivesCup: split.arrives } : undefined,
      });
      if (!here.current) return;
      if (!result.redirectUrl) {
        throw new Error(t('wallet.recharge_error_no_url', { defaultValue: 'El procesador no devolvió una URL de pago' }));
      }
      setRechargeStep('redirecting');
      // Hand off to the NETOPIA hosted payment page. After the user
      // completes / cancels there, NETOPIA redirects back to
      // /wallet?intent=<id> and the useEffect above takes over.
      window.location.href = result.redirectUrl;
    } catch (err) {
      if (!here.current) return;
      // What comes out of it, or what arrives, is not what this page said (TG-493): now it does, and the person decides.
      if (isRechargeShortfallNotShown(err)) {
        shortfallRead.current++;
        setShortfall(err.owedCup);
        setQuotedRate(err.exchangeRate);
        setShortfallAsked(true);
        setRechargeLoading(false);
        return;
      }
      // The country on the page is not the one of the phone any more: it shows it, or asks for it.
      if (isBillingCountryNeeded(err)) {
        card.refused(err.country);
        setRechargeLoading(false);
        askForCountry();
        return;
      }
      // A card paid from Cuba: the function's own text is English.
      setRechargeError(isCardRegionRefusal(err)
        ? t('wallet.recharge_error_region')
        : err instanceof Error ? err.message : t('wallet.recharge_error_generic', { defaultValue: 'Error al iniciar la recarga' }));
      setRechargeLoading(false);
    }
  }

  function askForCountry() {
    setCountryMissing(true);
    document.getElementById('wallet-card-country')?.focus();
  }
  // After the server refused the country: until the payment stops being opened, the field cannot take the focus.
  useEffect(() => {
    if (countryMissing && !rechargeLoading) document.getElementById('wallet-card-country')?.focus();
  }, [countryMissing, rechargeLoading]);

  function showAmountProblem() {
    if (amountProblem) setRechargeError(t(`recharge.error_amount_${amountProblem}`, { ...RECHARGE_LIMITS.customer }));
  }

  function handleRechargeReset() {
    setRechargeStep('amount');
    setRechargeAmount('');
    setRechargeError(null);
    setSuccessIntentId(null);
    setReturnIntent('');
    window.history.replaceState({}, '', '/wallet');
  }

  // RECARGA V2: input is USD net. Derive fee + charge for preview using
  // the shared helpers so the on-screen math is byte-identical to what
  // the server (create-netopia-payment-intent) charges.
  // Only an amount that can be paid gets a preview.
  const { amountUsd, problem: amountProblem } = checkRechargeAmount(rechargeAmount);
  // Null while something is owed and the amount or the exchange rate is not known: then the server does not open the payment.
  // With nothing owed, only after the server said that less arrives than what this page had said.
  const rechargeRate = quotedRate ?? exchangeRate;
  const split = (shortfall > 0 || shortfallAsked) && amountUsd !== null && isUsableUsdCupRate(rechargeRate)
    ? splitRechargeCup(Math.round(amountUsd * rechargeRate), shortfall) : null;

  // "Este mes": every completed ride of the month, cash included, with its value
  // (00778). It is not what the person spent: a shared or company ride counts whole.
  const monthRides = month?.ride_count ?? 0;
  const monthValue = month?.total_fare_cup ?? null;
  // The first dollars of the page: the source of the rate goes under them, once (TG-489). A balance of 0
  // shows none, and then they are the ones of the month or of the movements. The movements of a wallet
  // that moved to dollars take the rate of that day, and nobody kept where it came from.
  const movementsRate = isUsableUsdCupRate(balance?.migrationRate) ? balance.migrationRate : exchangeRate;
  /** The dollars said of a movement, or 0: an FX row says none, and "≈ $0.00" says nothing. */
  const movementUsd = (movement: WalletMovement): number => {
    if (movement.kind === 'fx' || !isUsableUsdCupRate(movementsRate)) return 0;
    const usd = Math.abs(movement.net_amount) / movementsRate;
    return usd >= 0.005 ? usd : 0;
  };
  const rateSourceAt = !rateFromElToque ? null
    : balanceUsdLine ? 'balance'
    : monthRides > 0 && monthValue != null ? 'month'
    : !isUsableUsdCupRate(balance?.migrationRate) && history.items.some((movement) => movementUsd(movement) > 0) ? 'movements'
    : null;

  const movementsFailed = (
    <WebEmptyState
      title={t('common:wallet.movements_load_failed')}
      description={t('common:wallet.movements_load_failed_desc')}
      action={{ label: t('common:retry'), onClick: wallet.retryHistory }}
    />
  );

  return (
    <>
    <main className="page-main">
      <div className="page-container" style={{ overflowWrap: 'anywhere' }}>
        <Link href="/" aria-label={t('wallet.back_home', { defaultValue: 'Volver al inicio' })} style={{ display: 'inline-block', padding: '0.25rem 0', color: 'var(--primary-text)', textDecoration: 'none', fontSize: '0.875rem' }}>
          {t('wallet.back_home_link', { defaultValue: '← Inicio' })}
        </Link>

        <h1 style={{ fontSize: 'clamp(1.5rem, 4vw, 2rem)', fontWeight: 800, marginTop: '0.75rem', marginBottom: '1.5rem' }}>
          {t('wallet.title', { defaultValue: 'TriciCoin' })}
        </h1>

        {/* ═══ Wallet v2 migration banner (dismissible) ═══
            1 TriciCoin = 1 CUP: the card below shows TriciCoin and, under it, the dollar value. It said
            "1 TriciCoin ≡ 1 USD" until cross-review R1-01 (text chosen by Eduardo, 2026-12-09). */}
        {!migrationDismissed && balance?.availableUsdCents != null && balance.migrationBonusPct != null && (() => {
          const bonusPct = balance.migrationBonusPct ?? 0;
          const usdCents = balance.availableUsdCents ?? 0;
          const showsBonus = bonusPct > 0;
          const bonusUsd = (usdCents / 100 / (1 + bonusPct / 100)) * (bonusPct / 100);
          return (
            <div role="alert" style={{ marginBottom: '1rem', borderRadius: '1rem', border: '1px solid var(--warning-border)', background: 'var(--warning-bg)', color: 'var(--warning-text)', padding: '1rem' }}>
              <p style={{ fontSize: '0.85rem', fontWeight: 700, margin: '0 0 0.25rem' }}>
                {showsBonus
                  ? t('wallet.migration_bonus_title', { defaultValue: '🎁 ¡Nuevo TriciCoin con bono!' })
                  : t('wallet.migration_title', { defaultValue: 'TriciCoin actualizado' })}
              </p>
              <p style={{ fontSize: '0.8rem', margin: '0 0 0.75rem', lineHeight: 1.4 }}>
                {showsBonus
                  ? t('wallet.migration_bonus_text', { bonus: bonusUsd.toFixed(2), percent: bonusPct.toFixed(0), defaultValue: 'Tu saldo ahora guarda su valor en dólares: lo ves en TriciCoin (1 TriciCoin = 1 CUP) y, debajo, cuánto vale en USD. Te regalamos ~${{bonus}} ({{percent}}%) como bienvenida al nuevo modelo.' })
                  : t('wallet.migration_text', { defaultValue: 'Tu saldo ahora guarda su valor en dólares: lo ves en TriciCoin (1 TriciCoin = 1 CUP) y, debajo, cuánto vale en USD.' })}
              </p>
              <button
                onClick={() => { localStorage.setItem('tricigo_wallet_migration_ack', '1'); setMigrationDismissed(true); }}
                style={{ background: '#ea580c', color: 'var(--on-primary)', border: 'none', borderRadius: '999px', padding: '0.4rem 1rem', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}
              >
                {t('wallet.migration_ack', { defaultValue: 'Entendido' })}
              </button>
            </div>
          );
        })()}

        {/* ═══ Balance card. The focus moves here with "Reintentar": its button goes away. ═══ */}
        <div className="wallet-balance-card" tabIndex={-1} style={{ outline: 'none' }}>
          {wallet.loading ? (
            <div role="status" style={{ textAlign: 'center', padding: '1rem 0' }}>
              <p style={{ fontSize: '0.875rem', opacity: 0.8 }}>{t('wallet.loading_balance', { defaultValue: 'Cargando saldo...' })}</p>
            </div>
          ) : !balance ? (
            // Never a 0: nothing was read (TG-454).
            <div role="alert" style={{ textAlign: 'center', padding: '0.5rem 0' }}>
              <p style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 0.25rem' }}>{t('wallet.load_error_title')}</p>
              <p style={{ fontSize: '0.8rem', margin: '0 0 0.85rem', lineHeight: 1.4 }}>{t('common:wallet.movements_load_failed_desc')}</p>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus();
                  reloadWallet();
                }}
                className="btn-base"
                style={{ position: 'relative', zIndex: 1, background: '#fff', color: 'var(--primary-on-white)', border: 'none', cursor: 'pointer' }}
              >
                {t('common:retry')}
              </button>
            </div>
          ) : (
            <>
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.8, margin: '0 0 0.25rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2" /><line x1="1" y1="10" x2="23" y2="10" /></svg>
                {t('wallet.available_balance', { defaultValue: 'Saldo disponible' })}
              </p>
              {/* The whole balance at today's rate, followed by its protected part (TG-111). */}
              <p style={{ fontSize: 'clamp(1.5rem, 8.9vw, 2rem)', fontWeight: 800, margin: '0 0 0.1rem' }}>
                {formatTriciCoin(balance.available)}
              </p>
              {balanceUsdLine && (
                <p style={{ fontSize: '0.8rem', opacity: 0.85, margin: 0 }}>
                  {balanceUsdLine}
                </p>
              )}
              {rateSourceAt === 'balance' && <RateSource style={{ color: 'inherit', opacity: 0.85 }} />}
              {wallet.failed && (
                <p role="status" style={{ fontSize: '0.8rem', margin: '0.5rem 0 0' }}>{t('rider:home.balance_last_known')}</p>
              )}
              {balance.held > 0 && (
                <div style={{ marginTop: '0.75rem', padding: '0.5rem 0.75rem', background: 'rgba(255,255,255,0.15)', borderRadius: '0.5rem' }}>
                  <p style={{ fontSize: '0.75rem', opacity: 0.8, margin: 0 }}>
                    {t('wallet.held', { amount: formatTriciCoin(balance.held), defaultValue: 'Retenido: {{amount}}' })}
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        {/* ═══ Regalar (gift P2P) — prominent action card so it isn't buried
            between the balance and recharge sections ═══ */}
        <Link
          href="/wallet/gift"
          aria-label={t('wallet.gift_aria', { defaultValue: 'Enviar un regalo de TriciCoin' })}
          style={{
            display: 'flex', alignItems: 'center', gap: 'min(0.85rem, 4vw)',
            width: '100%', padding: '1rem min(1rem, 4.5vw)', marginBottom: '1rem', borderRadius: '0.9rem',
            border: '1.5px solid var(--primary)', background: 'rgba(255,77,0,0.10)',
            color: 'var(--text-primary)', textDecoration: 'none',
          }}
        >
          <span style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: '2.6rem', height: '2.6rem', borderRadius: '0.7rem', flexShrink: 0,
            background: 'rgba(255,77,0,0.16)', color: 'var(--primary-text)',
          }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 12 20 22 4 22 4 12" /><rect x="2" y="7" width="20" height="5" /><line x1="12" y1="22" x2="12" y2="7" /><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z" /><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" /></svg>
          </span>
          <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.1rem' }}>
            <span style={{ fontWeight: 700, fontSize: '0.95rem' }}>{t('wallet.gift', { defaultValue: 'Regalar' })}</span>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-tertiary)' }}>{t('wallet.gift_subtitle', { defaultValue: 'Envía saldo a un amigo' })}</span>
          </span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><polyline points="9 18 15 12 9 6" /></svg>
        </Link>

        {/* ═══ Recharge section. The focus moves here with "Reintentar": its button goes away. ═══ */}
        <div id="wallet-recharge" className="wallet-section-card" tabIndex={-1} style={{ marginBottom: '1rem', paddingInline: 'min(1rem, 4.5vw)', outline: 'none' }}>
          <p style={{ fontSize: '0.9rem', fontWeight: 700, margin: '0 0 0.75rem' }}>
            {t('wallet.recharge_title', { defaultValue: 'Comprar TriciCoin' })}
          </p>

          {ownerUnknown && (recharge.owned === 'unread' && !askingOwner ? (
            <div role="alert" style={{ textAlign: 'center', padding: '0.5rem 0' }}>
              <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0 0 0.85rem', lineHeight: 1.5 }}>
                {t('account.company_payment_unread')}
              </p>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus();
                  void askOwner();
                }}
                className="btn-base btn-secondary-outline"
                style={{ minHeight: 48, cursor: 'pointer' }}
              >
                {t('common:retry')}
              </button>
              <p style={{ margin: '0.85rem 0 0', fontSize: '0.875rem' }}>
                <Link href="/support" style={{ display: 'inline-block', padding: '0.75rem 0.5rem', color: 'var(--primary-text)', fontWeight: 600 }}>
                  {t('recharge_check.support')}
                </Link>
              </p>
            </div>
          ) : (
            <p role="status" style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', textAlign: 'center', margin: 0, padding: '1rem 0', lineHeight: 1.5 }}>
              {t('account.company_payment_asking')}
            </p>
          ))}

          {!ownerUnknown && rechargeStep === 'amount' && (
            <>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', margin: '0 0 0.75rem' }}>
                {t('wallet.recharge_desc', { defaultValue: 'Compra TriciCoin con tarjeta de crédito o débito. Te vamos a llevar al sitio seguro del procesador para que completes el pago.' })}
              </p>

              {/* The payment functions refuse a card paid from Cuba (cf-ipcountry): say so before
                  the amount, not after "Continuar al pago". */}
              <p
                style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', background: 'var(--bg-hover)', borderRadius: '0.6rem', padding: '0.6rem min(0.75rem, 3.5vw)', margin: '0 0 0.75rem', lineHeight: 1.45 }}
              >
                {t('wallet.recharge_cuba_notice')}{' '}
                <Link href="/recargar" style={{ color: 'var(--primary-text)', fontWeight: 600 }}>
                  {t('wallet.recharge_cuba_link')}
                </Link>
                <br />
                <InPersonRecharge />
              </p>

              {/* Quick amounts (USD) */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
                {QUICK_AMOUNTS_CUSTOMER.map((amt) => (
                  <button
                    key={amt}
                    // Nothing changes while the payment opens: it opens with the amount that was sent.
                    disabled={rechargeLoading}
                    onClick={() => { setRechargeAmount(String(amt)); setRechargeError(null); }}
                    className="btn-base"
                    style={{
                      padding: '0.4rem 0.8rem',
                      fontSize: '0.8rem',
                      background: rechargeAmount === String(amt) ? 'var(--primary)' : 'var(--bg-hover)',
                      color: rechargeAmount === String(amt) ? 'var(--on-primary)' : 'var(--text-secondary)',
                      cursor: rechargeLoading ? 'not-allowed' : 'pointer',
                      borderRadius: '2rem',
                      border: 'none',
                      fontFamily: 'inherit',
                    }}
                  >
                    ${amt}
                  </button>
                ))}
              </div>

              {/* Custom amount (USD) */}
              <div style={{ marginBottom: '0.5rem' }}>
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={t('wallet.recharge_amount_placeholder', { defaultValue: 'Monto en USD' })}
                  aria-label={t('wallet.recharge_amount_aria', { defaultValue: 'Monto de recarga en USD' })}
                  disabled={rechargeLoading}
                  value={rechargeAmount}
                  onChange={(e) => { setRechargeAmount(e.target.value); setRechargeError(null); }}
                  onBlur={() => { if (rechargeAmount.trim()) showAmountProblem(); }}
                  aria-describedby="wallet-recharge-range"
                  className="input-base"
                  style={{ width: '100%', paddingInline: 'min(1rem, 5vw)' }}
                />
                <p id="wallet-recharge-range" style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', margin: '0.35rem 0 0', lineHeight: 1.45 }}>
                  {t('recharge.amount_range', { ...RECHARGE_LIMITS.customer, pct: RECHARGE_FEE_PCT * 100, feeMin: RECHARGE_FEE_MIN_USD.toFixed(2) })}
                </p>
              </div>

              <FormField
                id="wallet-card-country"
                label={t('common:wallet.card_country')}
                hint={t('common:wallet.card_country_hint')}
                error={!countryMissing ? null : !card.country ? t('common:wallet.card_country_required') : card.changed ? t('common:wallet.card_country_changed') : null}
                style={{ margin: '0.75rem 0' }}
              >
                {(control) => (
                  <CardCountrySelect
                    {...control}
                    disabled={rechargeLoading}
                    value={card.country}
                    onChange={(code) => { card.choose(code); setCountryMissing(false); }}
                    className="input-base"
                    style={{ width: '100%', minHeight: 48, paddingInline: 'min(1rem, 5vw)' }}
                  />
                )}
              </FormField>

              {/* Charge breakdown (additive fee). The translated string carries
                  the <strong> markup around the total; content is fully
                  app-controlled (formatted numbers only), so rendering it via
                  dangerouslySetInnerHTML is safe and keeps the bold emphasis. */}
              {amountUsd !== null && (
                <p
                  style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem' }}
                  dangerouslySetInnerHTML={{ __html: t('wallet.recharge_breakdown', { charge: computeRechargeChargeUsd(amountUsd).toFixed(2), fee: computeRechargeFeeUsd(amountUsd).toFixed(2), defaultValue: 'Pagarás <strong>${{charge}} USD</strong> (incluye ${{fee}} de comisión de servicio)' }) }}
                />
              )}

              {(shortfall > 0 || split) && (
                <p
                  role={shortfallAsked ? 'alert' : undefined}
                  style={{ fontSize: '0.8rem', lineHeight: 1.45, color: 'var(--text-primary)', background: 'var(--primary-alpha-10)', borderRadius: '0.5rem', padding: '0.6rem 0.75rem', margin: '0 0 0.5rem' }}
                >
                  {shortfall === 0
                    ? t('common:wallet.recharge_shortfall_gone')
                    : split ? t('common:wallet.recharge_shortfall_owed', { covers: formatTriciCoinNumber(split.covers) })
                    : t('common:wallet.recharge_shortfall_unknown', { owed: formatTriciCoinNumber(shortfall) })}
                  {split && <> <strong>{t('common:wallet.recharge_shortfall_arrives', { arrives: formatTriciCoinNumber(split.arrives) })}</strong></>}
                  {split && split.stillOwed > 0 && <> {t('common:wallet.recharge_shortfall_rest', { rest: formatTriciCoinNumber(split.stillOwed) })}</>}
                  {shortfallAsked && split && <> {t('common:wallet.recharge_shortfall_again')}</>}
                </p>
              )}

              {rechargeError && (
                <p role="alert" aria-live="assertive" style={{ fontSize: '0.8rem', color: 'var(--ride-canceled-text)', margin: '0 0 0.5rem' }}>{rechargeError}</p>
              )}

              {/* Without the settings of the provider there is no way to the payment. The amount stays. */}
              {wallet.providerFailed ? (
                <>
                  <p role="alert" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem' }}>{t('wallet.recharge_load_error')}</p>
                  <button
                    type="button"
                    onClick={wallet.retryProvider}
                    aria-label={`${t('common:retry')}: ${t('wallet.recharge_title')}`}
                    className="btn-base btn-secondary-outline"
                    style={{ width: '100%' }}
                  >
                    {t('common:retry')}
                  </button>
                </>
              ) : (
                <button
                  onClick={handleStartRecharge}
                  disabled={rechargeLoading || !rechargeAmount || !providerConfig?.enabled}
                  aria-label={t('wallet.recharge_continue_aria', { defaultValue: 'Continuar al pago' })}
                  className="btn-base btn-primary-solid"
                  style={{
                    width: '100%',
                    cursor: rechargeLoading || !rechargeAmount ? 'not-allowed' : 'pointer',
                    opacity: rechargeLoading || !rechargeAmount ? 0.6 : 1,
                  }}
                >
                  {rechargeLoading
                    ? t('wallet.recharge_preparing', { defaultValue: 'Preparando pago...' })
                    : t('wallet.recharge_continue', { defaultValue: 'Continuar al pago' })}
                </button>
              )}

              {providerConfig && !providerConfig.enabled && (
                <p style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', margin: '0.5rem 0 0', textAlign: 'center' }}>
                  {t('wallet.recharge_unavailable', { defaultValue: 'Compra de TriciCoin con tarjeta no disponible temporalmente' })}
                </p>
              )}
            </>
          )}

          {!ownerUnknown && rechargeStep === 'redirecting' && (
            <div style={{ textAlign: 'center', padding: '1.5rem 0' }}>
              {/* Visual: brand-tinted circle with external-link SVG (no emoji). */}
              <div
                aria-hidden
                style={{
                  width: 56, height: 56, borderRadius: '50%',
                  background: 'var(--primary-alpha-10)',
                  color: 'var(--primary-text)',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  marginBottom: '0.75rem',
                }}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  <polyline points="15 3 21 3 21 9" />
                  <line x1="10" y1="14" x2="21" y2="3" />
                </svg>
              </div>
              <p style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.25rem' }}>{t('wallet.redirecting_title', { defaultValue: 'Redirigiéndote al procesador…' })}</p>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', margin: 0 }}>
                {t('wallet.redirecting_desc', { defaultValue: 'Vas a completar el pago de forma segura fuera de TriciGo.' })}
              </p>
            </div>
          )}

          {!ownerUnknown && rechargeStep === 'success' && (
            <div style={{ textAlign: 'center', padding: '1rem 0' }}>
              {/* Visual: checkmark when the credit is confirmed, clock while it
                  is still settling. The badge is the first thing read, so it
                  must not say "done" over an unresolved intent. */}
              <div
                aria-hidden
                style={{
                  width: 64, height: 64, borderRadius: '50%',
                  background: rechargeSettled ? 'rgba(22, 163, 74, 0.12)' : 'rgba(217, 119, 6, 0.12)',
                  color: rechargeSettled ? '#16a34a' : '#d97706',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  marginBottom: '0.75rem',
                }}
              >
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  {rechargeSettled
                    ? <polyline points="20 6 9 17 4 12" />
                    : <><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></>}
                </svg>
              </div>
              <p style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 0.25rem' }}>
                {rechargeSettled
                  ? t('wallet.success_title', { defaultValue: 'Recarga exitosa' })
                  : t(returnResult === 'confirming' || returnResult === 'unconfirmed' ? `recharge_return.${returnResult}_title` : 'wallet.settling_title')}
              </p>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 1rem' }}>
                {rechargeSettled
                  ? t('wallet.success_desc', { defaultValue: 'Tu saldo ha sido actualizado.' })
                  : recharge.unprocessed ? t('recharge_check.not_started')
                  : returnResult === 'unconfirmed' ? t('recharge_return.unconfirmed_help')
                  : t(returnResult === 'confirming' ? 'wallet.confirming_desc' : 'wallet.settling_desc')}
              </p>
              {/* RECARGA V2: surface the receipt as soon as the user lands on success.
                  The PDF generation runs async post-webhook (a few seconds), so the
                  receipts page handles the "still generating" state — clicking
                  here always works, even if the file isn't ready yet. */}
              <div
                style={{
                  display: 'flex',
                  gap: '0.5rem',
                  justifyContent: 'center',
                  flexWrap: 'wrap',
                }}
              >
                {successIntentId && (
                  <Link
                    href="/wallet/receipts"
                    aria-label={t('wallet.view_receipt_aria', { defaultValue: 'Ver mis comprobantes de recarga' })}
                    className="btn-base btn-primary-solid"
                    style={{ cursor: 'pointer', textDecoration: 'none', opacity: receiptReady ? 1 : 0.85 }}
                  >
                    {receiptReady
                      ? t('wallet.view_receipt', { defaultValue: 'Ver recibo' })
                      : t('wallet.generating_receipt', { defaultValue: 'Generando recibo…' })}
                  </Link>
                )}
                {/* Paying again is offered only after a result. While the payment can
                    still be charged there is no way to the form from here. */}
                {recharge.pending ? <RechargePending intentId={returnIntent} recharge={recharge} /> : (
                  <button
                    onClick={handleRechargeReset}
                    className="btn-base btn-secondary-outline"
                    style={{ cursor: 'pointer' }}
                  >
                    {rechargeSettled ? t('wallet.another_recharge', { defaultValue: 'Realizar otra recarga' }) : t('wallet.back_to_wallet')}
                  </button>
                )}
              </div>
            </div>
          )}

          {!ownerUnknown && rechargeStep === 'failed' && (
            <div style={{ textAlign: 'center', padding: '1rem 0' }}>
              {/* Visual: error badge with alert-triangle SVG (no emoji).
                  Note: the P2P Transfer section that lived here in master was
                  intentionally removed in Phase A (closed-loop TriciCoin) —
                  merge conflict resolution drops it. */}
              <div
                aria-hidden
                style={{
                  width: 64, height: 64, borderRadius: '50%',
                  background: 'rgba(220, 38, 38, 0.10)',
                  color: '#dc2626',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  marginBottom: '0.75rem',
                }}
              >
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  <line x1="12" y1="9" x2="12" y2="13" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
              </div>
              <p style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 0.25rem' }}>{t('wallet.failed_title', { defaultValue: 'Pago no completado' })}</p>
              <p style={{ fontSize: '0.8rem', color: 'var(--ride-canceled-text)', margin: '0 0 1rem' }}>
                {rechargeError ?? t('wallet.failed_desc', { defaultValue: 'El pago no pudo ser procesado.' })}
              </p>
              <button
                onClick={handleRechargeReset}
                className="btn-base btn-secondary-outline"
                style={{ cursor: 'pointer' }}
              >
                {t('wallet.retry', { defaultValue: 'Intentar de nuevo' })}
              </button>
            </div>
          )}
        </div>

        {/* ═══ Este mes: every completed ride (TG-122) ═══ */}
        {monthRides > 0 && (
          <div style={{ marginBottom: '1.5rem' }}>
            <p style={{ fontSize: '0.85rem', fontWeight: 700, margin: '0 0 0.5rem' }}>{t('wallet.this_month', { defaultValue: 'Este mes' })}</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 6rem), 1fr))', gap: '0.5rem' }}>
              {[
                { label: t('wallet.month_rides', { count: monthRides }), value: String(monthRides), cup: null as number | null },
                // A ride without a stored fare leaves the total unknown: only the count.
                ...(monthValue != null ? [
                  { label: t('wallet.month_value'), value: formatCUP(monthValue), cup: monthValue },
                  { label: t('wallet.month_average'), value: formatCUP(monthValue / monthRides), cup: monthValue / monthRides },
                ] : []),
              ].map((m) => (
                <div key={m.label} style={{ padding: '0.85rem 0.6rem', borderRadius: '0.75rem', border: '1px solid var(--border-light)', background: 'var(--bg-card)', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--text-primary)' }}>{m.value}</div>
                  {m.cup != null && isUsableUsdCupRate(exchangeRate) ? (
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-tertiary)', marginTop: 1 }}>&asymp; ${(m.cup / exchangeRate).toFixed(2)}</div>
                  ) : null}
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-tertiary)', marginTop: 2 }}>{m.label}</div>
                </div>
              ))}
            </div>
            {rateSourceAt === 'month' && <RateSource style={{ marginTop: '0.4rem' }} />}
          </div>
        )}

        {/* ═══ Transaction history ═══ */}
        <div>
          {/* Persistent receipts link — antes /wallet/receipts sólo era
              alcanzable tras una recarga; ahora siempre desde el wallet. */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: '1rem', margin: '0 0 0.5rem' }}>
            <p style={{ fontSize: '1rem', fontWeight: 700, margin: 0 }}>{t('wallet.history_title', { defaultValue: 'Historial de transacciones' })}</p>
            <Link href="/wallet/receipts" style={{ padding: '0.35rem 0', fontSize: '0.8rem', fontWeight: 600, color: 'var(--primary-text)', textDecoration: 'none' }}>
              {t('wallet.view_receipts', { defaultValue: 'Ver recibos →' })}
            </Link>
          </div>

          {openedGift && (
            <div className="wallet-tx-item" style={{ ...ROW_STYLE, marginBottom: '0.75rem', borderColor: 'var(--primary)' }}>
              <div style={{ ...ROW_TEXT_STYLE, display: 'block' }}>
                <p style={{ fontSize: 'var(--text-sm)', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>{t('wallet.gift_opened_title')}</p>
                {openedGiftNote && (
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.15rem 0 0' }}>{openedGiftNote}</p>
                )}
                {openedGift.gift_reversed && (
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.15rem 0 0' }}>{t('wallet.gift_opened_reversed')}</p>
                )}
                {openedGift.account_id !== accountId && openedGift.account_type === 'tricicoin' && (
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.15rem 0 0' }}>{t('wallet.gift_opened_driver')}</p>
                )}
                <p style={{ fontSize: '0.7rem', color: 'var(--text-tertiary)', margin: '0.15rem 0 0' }}>
                  {getRelativeDay(openedGift.created_at, t('wallet.date_today', { defaultValue: 'Hoy' }), t('wallet.date_yesterday', { defaultValue: 'Ayer' }))} &middot; {formatTime(openedGift.created_at)}
                </p>
              </div>
              <span style={{ ...ROW_AMOUNT_STYLE, fontSize: '0.9rem', fontWeight: 700, color: 'var(--ride-completed-text)' }}>+{formatTriciCoin(openedGift.net_amount)}</span>
            </div>
          )}

          {/* Without a balance there is no account to list: it says that the movements could
              not be read, with no filters. Its "Reintentar" reads the balance too. */}
          {!balance && !wallet.loading ? movementsFailed : (<>
          <div className="wallet-filter-tabs" role="tablist" aria-label={t('wallet.filter_label', { defaultValue: 'Filtrar transacciones' })}>
            {FILTER_TAB_KEYS.map((tabKey) => {
              const tabLabel = filterTabLabel(tabKey, t);
              return (
              <button
                key={tabKey}
                role="tab"
                aria-selected={history.filter === tabKey}
                disabled={history.filtersOff && tabKey !== 'all'}
                aria-label={t('wallet.filter_aria', { label: tabLabel, defaultValue: 'Filtrar por {{label}}' })}
                onClick={() => wallet.setFilter(tabKey)}
                style={{
                  padding: '0.5rem 1rem',
                  borderRadius: 'var(--radius-full)',
                  border: 'none',
                  background: history.filter === tabKey ? 'var(--primary)' : 'var(--bg-hover)',
                  color: history.filter === tabKey ? 'var(--on-primary)' : 'var(--text-secondary)',
                  fontWeight: history.filter === tabKey ? 600 : 500,
                  fontSize: 'var(--text-sm)',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  transition: 'all var(--transition-fast)',
                  fontFamily: 'inherit',
                  minHeight: '36px',
                }}
              >
                {tabLabel}
              </button>
              );
            })}
          </div>

          {history.status === 'loading' && <WebSkeletonList count={4} />}

          {history.status === 'failed' && (history.items.length === 0 ? movementsFailed : (
            <p role="status" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
              {t('common:wallet.movements_load_failed')}
            </p>
          ))}

          {/* Nothing to show yet is not an empty history while there is more to read: below, "Cargar más". */}
          {history.status === 'ready' && history.items.length === 0 && !history.next && (
            <WebEmptyState
              icon="💰"
              title={history.filter !== 'all'
                ? t('wallet.empty_category_title', { defaultValue: 'Sin transacciones en esta categoría' })
                : t('wallet.empty_title', { defaultValue: 'Sin transacciones' })}
              description={history.filter !== 'all'
                ? t('common:wallet.no_results_desc')
                : t('common:wallet.no_transactions_first_desc')}
              action={history.filter !== 'all'
                ? { label: t('wallet.show_all', { defaultValue: 'Mostrar todos' }), onClick: () => wallet.setFilter('all') }
                : { label: t('common:wallet.ride_history'), href: '/rides' }}
            />
          )}

          {rateSourceAt === 'movements' && <RateSource style={{ marginBottom: '0.5rem' }} />}
          {(history.items.length > 0 || (history.status === 'ready' && history.next)) && (
            <div className="wallet-tx-list">
              {history.items.map((movement) => {
                // The net of the transaction on this wallet, never 0 (00778).
                const amount = movement.net_amount;
                const isCredit = amount > 0;
                const ride = linkedRides?.get(walletRideId(movement) ?? '');
                const fare = walletRideFare(movement, amount, ride);
                const title = movementLabel(movement, t);
                const note = movementNote(movement, title);
                const payment = fare && (fare.partial
                  ? t('common:wallet.ride_partial_payment', { fare: formatCUP(fare.cup) })
                  : t('common:wallet.ride_full_payment', { fare: formatCUP(fare.cup) }));
                // FX rows preserve USD value by design: never show a USD gain/loss. The rest
                // take the rate of the migration if there is one, otherwise today's (parity
                // with the mobile wallet), and say nothing of a value that rounds to $0.00.
                const usdValue = movementUsd(movement);
                const usdCaption = movement.kind === 'fx'
                  ? t('wallet.fx_usd_unchanged', { defaultValue: 'Valor en USD sin cambios' })
                  : usdValue > 0 && `≈ ${isCredit ? '+' : '-'}$${usdValue.toFixed(2)}`;
                const small: CSSProperties = { fontSize: '0.7rem', color: 'var(--text-tertiary)', margin: '0.15rem 0 0' };
                const details = (
                  <>
                    {payment && <p style={small}>{payment}</p>}
                    <p style={small}>
                      {getRelativeDay(movement.created_at, t('wallet.date_today', { defaultValue: 'Hoy' }), t('wallet.date_yesterday', { defaultValue: 'Ayer' }))} &middot; {formatTime(movement.created_at)}
                    </p>
                  </>
                );
                const content = (
                  <>
                    <div style={ROW_TEXT_STYLE}>
                      <span style={{
                        width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                        background: isCredit ? 'var(--success)' : 'var(--error)',
                        marginRight: '0.75rem',
                      }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <p style={{ fontSize: 'var(--text-sm)', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}>
                          {title}
                        </p>
                        {!note && details}
                      </div>
                    </div>
                    <div style={ROW_AMOUNT_STYLE}>
                      <div>
                        <span style={{ fontSize: '0.9rem', fontWeight: 700, color: isCredit ? 'var(--ride-completed-text)' : 'var(--ride-canceled-text)' }}>
                          {isCredit ? '+' : '−'}{formatTriciCoin(Math.abs(amount))}
                        </span>
                        {usdCaption && (
                          <span style={{ display: 'block', fontSize: '0.65rem', color: 'var(--text-tertiary)', marginTop: 2 }}>
                            {usdCaption}
                          </span>
                        )}
                      </div>
                      {ride && <span aria-hidden="true" style={{ color: 'var(--text-secondary)' }}>›</span>}
                    </div>
                    {note && (
                      <div style={ROW_WHOLE_LINE_STYLE}>
                        <p style={movement.gift_note ? ROW_GIFT_NOTE_STYLE : ROW_NOTE_STYLE}>{note}</p>
                        {details}
                      </div>
                    )}
                  </>
                );
                return ride ? (
                  <Link key={movement.transaction_id} href={`/rides/${ride.id}`} className="wallet-tx-item" style={{ ...ROW_STYLE, textDecoration: 'none' }}>
                    {content}
                  </Link>
                ) : <div key={movement.transaction_id} className="wallet-tx-item" style={ROW_STYLE}>{content}</div>;
              })}

              {history.moreFailed && (
                <p role="alert" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.5rem 0 0', textAlign: 'center' }}>
                  {t('common:wallet.movements_load_failed')}
                </p>
              )}
              {history.next && (
                <button
                  onClick={wallet.loadMore}
                  disabled={history.loadingMore}
                  aria-label={t('wallet.load_more_aria', { defaultValue: 'Cargar más transacciones' })}
                  className="btn-base btn-secondary-outline"
                  style={{ width: '100%', marginTop: '0.25rem' }}
                >
                  {history.loadingMore ? <span className="spinner" style={{ width: 14, height: 14 }} /> : t('wallet.load_more', { defaultValue: 'Cargar más transacciones' })}
                </button>
              )}
            </div>
          )}
          </>)}
        </div>
      </div>
    </main>
    </>
  );
}
