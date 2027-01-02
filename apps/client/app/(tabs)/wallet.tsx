import React, { useEffect, useState, useCallback, useRef } from 'react';
import { View, FlatList, ActivityIndicator, RefreshControl, Image, Pressable, ScrollView, StyleSheet, useWindowDimensions, type TextStyle } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { useTabScreenEdges } from '@/hooks/useTabScreenEdges';
import { Text } from '@tricigo/ui/Text';
import { WalletMigrationBanner } from '@tricigo/ui/WalletMigrationBanner';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Button, buttonDisabledColors } from '@tricigo/ui/Button';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { scrollToView } from '@tricigo/ui/useRevealFocusedField';
import { useTranslation } from '@tricigo/i18n';
import { getOnlineStatus } from '@tricigo/api';
import { authService } from '@tricigo/api/services/auth';
import { walletService } from '@tricigo/api/services/wallet';
import { exchangeRateService } from '@tricigo/api/services/exchange-rate';
import { paymentService, isBillingCountryNeeded, isCardRegionRefusal, isRechargeShortfallNotShown } from '@tricigo/api/services/payment';
import {
  formatTriciCoin,
  formatCUP,
  formatUSD,
  trcToUsd,
  isUsableUsdCupRate,
  useWalletExchangeRate,
  getRelativeDay,
  movementNote,
  movementNoteLines,
  MOVEMENT_NOTE_LINES,
  triggerHaptic,
  triggerSelection,
  getErrorMessage,
  logger,
  computeRechargeFeeUsd,
  computeRechargeChargeUsd,
  splitRechargeCup,
  checkRechargeAmount,
  RECHARGE_LIMITS,
  translateNetopiaError,
  walletTxnIcon,
  walletUsdBreakdown,
} from '@tricigo/utils';
import type { MonthRideValue, WalletMovement, WalletMovementFilter } from '@tricigo/types';
import { useWalletRideLinks, walletRideId, walletRideFare, type WalletRide } from '@tricigo/utils/walletRideLinks';
import Toast from 'react-native-toast-message';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';
import { AnimatedCard } from '@tricigo/ui/AnimatedCard';
import { SuccessOverlay } from '@tricigo/ui/motion';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { useAuthStore } from '@/stores/auth.store';
import { useTokens } from '@/hooks/useTokens';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { beginBalanceRead, loadLastBalance } from '@/hooks/useHomeBalance';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useThemeStore } from '@/stores/theme.store';
import { Input } from '@tricigo/ui/Input';
import { CardCountryField, CardCountryPicker } from '@tricigo/ui/CardCountry';
import { useCardCountry } from '@tricigo/utils/cardCountry';
import { useDebouncePress } from '@tricigo/utils/useDebouncePress';
import { colors, SCREEN_GUTTER } from '@tricigo/theme';
import { Platform, useColorScheme, Linking, AppState, Alert, Keyboard } from 'react-native';
import { RIDE_CONFIG } from '@/config/ride';
import { useNetopiaCheckout, PaymentLoadingOverlay } from '@/components/NetopiaCheckout';
import { savePendingRecharge, loadPendingRecharge, clearPendingRecharge } from '@/lib/pendingRecharge';
import { defaultRechargeAmountUsd } from '@/lib/rechargeAmount';
import { movementTitle } from '@/lib/transactionTitle';
import { RechargeShortfallNotice, RechargeShortfallSummary } from '@/components/RechargeShortfallNotice';
import {
  HISTORY_MAX_PAGES,
  historyErrorCode,
  movementIconView,
  readHistory,
  sameCursor,
  withNextPage,
  type LoadedHistory,
} from '@/lib/walletHistory';
import { creditColor, ROW_AMOUNT, ROW_BODY, ROW_WHOLE_LINE, rowWords } from '@/lib/walletRow';
import { OpenedGift, useOpenedGift } from '@/components/OpenedGift';
import { InPersonRecharge } from '@/components/InPersonRecharge';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';

// Stripe SDK removed 2026-05-20 (NETOPIA cutover, see PROGRESS.md).
// Recharge opens NETOPIA's hosted payment page inside the in-app
// NetopiaCheckout WebView (useNetopiaCheckout), routed through the VPS
// CONNECT proxy when `netopia_proxy_enabled` is on — so a reputation-flagged
// IP (e.g. Cuban ETECSA) doesn't hit the Google Cloud Armor 403 — else it
// falls back to WebBrowser.openAuthSessionAsync (the pre-existing flow).
// NETOPIA redirects back to RETURN_URL_BASE + ?intent=<id>; we then poll the
// intent status natively (the DB is the source of truth).
//
// RETURN_URL_BASE is a universal link first — Android/iOS will intercept
// it and route to this app if associated domains / intent filters are
// honored on tricigo.com (see app.json). If that linkage breaks, swap
// to the custom scheme 'tricigo://wallet'.
const RETURN_URL_BASE = 'https://tricigo.com/app/client/wallet';

/** Recharge chips, in USD. */
const RECHARGE_PRESETS_USD = [20, 50, 100, 200] as const;

/** The widest label of the two in the three languages, at the normal text size ("Recarregar"). */
const QUICK_ACTION_LABEL_WIDTH = 92;
const QUICK_ACTION_STYLE = {
  flexGrow: 1,
  flexShrink: 1,
  justifyContent: 'center',
  alignItems: 'center',
  borderRadius: 20,
  overflow: 'hidden',
  minHeight: 96,
  paddingVertical: 18,
  paddingHorizontal: 12,
} as const;

/** The box of a quick action while it is touched, under its content: iOS has no ripple (TG-103). */
const QUICK_ACTION_PRESSED_FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

/**
 * Pressed feedback for the quick actions. android_ripple only paints on Android, so iOS
 * needs its own; a slight scale keeps the label's opacity, and so its contrast (TG-103).
 * It scales the content, from the Pressable's children function: the button's box stays in a
 * plain style object, because on iPhone a style function lost the size, border and fill of
 * other buttons (TG-150; pressableShape.test.ts).
 */
const QUICK_ACTION_PRESSED_SCALE = 0.96;

/**
 * The chips of the history, in screen order. The server filters (00778), so a chip shows every
 * movement of its kind and not only the ones already loaded (TG-122).
 */
const FILTERS: { key: WalletMovementFilter; labelKey: string; label: string }[] = [
  { key: 'all', labelKey: 'wallet.filter_all', label: 'Todos' },
  { key: 'recharges', labelKey: 'wallet.filter_recharge', label: 'Recargas' },
  { key: 'rides', labelKey: 'wallet.filter_rides', label: 'Viajes' },
  { key: 'gifts', labelKey: 'wallet.filter_gifts', label: 'Regalos' },
  { key: 'bonuses', labelKey: 'wallet.filter_bonus', label: 'Bonos' },
  { key: 'adjustments', labelKey: 'wallet.filter_adjustment', label: 'Ajustes' },
];

// TriciCoin images
const tricoinLogo = require('../../assets/coins/tricoin-logo.png');
const tricoinSmall = require('../../assets/coins/tricoin-small.png');
const tricoinStack = require('../../assets/coins/tricoin-stack.png');

const NO_MOVEMENTS: WalletMovement[] = [];

/** What scrolls in the recharge sheet: as tall as its content, or as the room over "Pagar con tarjeta". */
const SHEET_LIST = { flexGrow: 0, flexShrink: 1 } as const;

/** The margin of `Screen padded`: it goes inside the list, so nothing cuts the shadow of a card (P30). */
const GUTTER = SCREEN_GUTTER;

/** Trici Black over the orange and the amber (TG-399): 5.7:1 or more; white was 1.8 to 3.3:1. */
const ON_ORANGE = colors.brand.black;
const QUICK_ACTION_LABEL = { fontFamily: 'Montserrat_700Bold', fontSize: 15, marginTop: 8, letterSpacing: 0.3, textAlign: 'center' } as const;

/** A wallet nothing is known about yet. */
const NO_BALANCE = {
  available: 0, held: 0,
  availableUsdCents: null, heldUsdCents: null,
  migrationRate: null, migrationBonusPct: null,
  anchorUsdCents: null,
  unbackedCup: null,
};

/**
 * The dollars said of a movement at today's rate, or 0 when its row says none: an FX row keeps its
 * value, "≈ $0.00" says nothing, and before Wallet v2 no row had them.
 */
function movementUsd(movement: WalletMovement, availableUsdCents: number | null, rate: number | null): number {
  if (availableUsdCents == null || movement.kind === 'fx' || !isUsableUsdCupRate(rate)) return 0;
  const usd = trcToUsd(Math.abs(movement.net_amount), rate);
  return usd >= 0.005 ? usd : 0;
}

/** Where the rate comes from: elTOQUE's terms ask to be named (TG-489). */
function RateSource({ color, style }: { color: string; style?: TextStyle }) {
  const { t } = useTranslation('common');
  return (
    <Text style={{ fontSize: 12, color, ...style }}>
      {t('wallet.rate_source', { defaultValue: 'Tasa informal de elTOQUE' })}
    </Text>
  );
}

// Web wallet: full-featured wallet UI for Expo web
function ridePaymentLabel(
  movement: WalletMovement,
  ride: WalletRide | undefined,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  const fare = walletRideFare(movement, movement.net_amount, ride);
  if (!fare) return null;
  return fare.partial
    ? t('common:wallet.ride_partial_payment', { fare: formatCUP(fare.cup) })
    : t('common:wallet.ride_full_payment', { fare: formatCUP(fare.cup) });
}

function WebWalletScreen() {
  const screenEdges = useTabScreenEdges('wallet');
  const { t } = useTranslation('common');
  const userId = useAuthStore((s) => s.user?.id);

  // Core wallet state — Wallet v2 phase 2: holds the legacy CUP-pegged
  // available/held PLUS the new USD-cents fields surfaced by the
  // 00242 migration. Old display path keeps reading available/held.
  const [balance, setBalance] = useState<{
    available: number;
    held: number;
    availableUsdCents: number | null;
    heldUsdCents: number | null;
    migrationRate: number | null;
    migrationBonusPct: number | null;
    anchorUsdCents: number | null;
  }>({
    available: 0, held: 0,
    availableUsdCents: null, heldUsdCents: null,
    migrationRate: null, migrationBonusPct: null,
    anchorUsdCents: null,
  });
  const [accountId, setAccountId] = useState<string | null>(null);
  const openedGift = useOpenedGift(userId);
  const [balanceRead, setBalanceRead] = useState(false);
  const noGiftBalance = balanceRead && balance.available <= 0;
  // What is loaded for the chip that is chosen; null until it is read.
  const [history, setHistory] = useState<LoadedHistory | null>(null);
  const movements = history?.items ?? NO_MOVEMENTS;
  const linkedRides = useWalletRideLinks(userId && accountId ? `${userId}:${accountId}` : null, movements, walletService.getTransactionRides);
  const [movementsFailed, setMovementsFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<WalletMovementFilter>('all');
  const [filtersOff, setFiltersOff] = useState(false);
  /** The newest read of the history: an answer of another one says nothing. */
  const historySeqRef = useRef(0);

  // Wallet v2 phase 2: dismissal state for the migration banner.
  // AsyncStorage falls back to localStorage on web automatically.
  const WEB_MIGRATION_BANNER_KEY = '@tricigo/wallet_v2_banner_dismissed';
  const [migrationBannerDismissed, setMigrationBannerDismissed] = useState(true);
  useEffect(() => {
    AsyncStorage.getItem(WEB_MIGRATION_BANNER_KEY).then((v) => {
      setMigrationBannerDismissed(v === '1');
    });
  }, []);
  const dismissWebMigrationBanner = useCallback(() => {
    setMigrationBannerDismissed(true);
    AsyncStorage.setItem(WEB_MIGRATION_BANNER_KEY, '1').catch(() => { /* best-effort */ });
  }, []);

  const [loadingMore, setLoadingMore] = useState(false);

  // Recharge state
  const [exchangeRate, refreshUsdRate, rateFromElToque] = useWalletExchangeRate(userId, exchangeRateService.getConfirmedRate);

  // Wallet v2 PR 4: receipt index by payment_intent_id so each recharge
  // txn can render a "Descargar comprobante" button.
  const [receiptByPiId, setReceiptByPiId] = useState<Map<string, { receipt_no: string; pdf_storage_path: string | null }>>(new Map());
  const [openingReceipt, setOpeningReceipt] = useState<string | null>(null);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Fetch wallet data.
  // ensureAccount is idempotent on the server side, balance/account
  // queries don't depend on it, and the exchange rate is fully
  // independent — they all batch into a single round-trip wave.
  // Only the history blocks on account.id resolution from
  // getAccount, so we wait for the wave before issuing it.
  const filterRef = useRef<WalletMovementFilter>('all');
  const loadHistory = useCallback(async (account: string): Promise<void> => {
    const seq = ++historySeqRef.current;
    const filter = filterRef.current;
    const current = () => seq === historySeqRef.current;
    setLoadingMore(false);
    try {
      const page = await readHistory(account, filter, null, 1, current);
      if (!current()) return;
      setHistory(page);
      setFiltersOff(page.degraded);
      setMovementsFailed(false);
    } catch (err) {
      if (!current()) return;
      // The server cannot filter (00778 not there): back to "Todos".
      if (filter !== 'all' && historyErrorCode(err) === 'WALLET_FILTER_UNAVAILABLE') {
        filterRef.current = 'all';
        setActiveFilter('all');
        await loadHistory(account);
        return;
      }
      setMovementsFailed(true);
      logger.error('Wallet history error', { error: String(err) });
    }
  }, []);

  const selectFilter = useCallback((filter: WalletMovementFilter) => {
    if (filter === filterRef.current) return;
    filterRef.current = filter;
    setActiveFilter(filter);
    setHistory(null);
    setMovementsFailed(false);
    if (accountId) void loadHistory(accountId);
  }, [accountId, loadHistory]);

  const fetchData = useCallback(async () => {
    if (!userId) return;
    refreshUsdRate();
    try {
      const [, balanceData, account] = await Promise.all([
        walletService.ensureAccount(userId),
        walletService.getBalance(userId),
        walletService.getAccount(userId),
      ]);
      setBalance(balanceData);
      setBalanceRead(true);
      setAccountId(account?.id ?? null);

      if (account?.id) await loadHistory(account.id);

      // Wallet v2 PR 4: load user receipts so we can render the
      // "Descargar comprobante" button on matching recharge txns.
      try {
        const receipts = await walletService.getReceipts(userId, 100);
        const map = new Map<string, { receipt_no: string; pdf_storage_path: string | null }>();
        for (const r of receipts) {
          map.set(r.payment_intent_id, { receipt_no: r.receipt_no, pdf_storage_path: r.pdf_storage_path });
        }
        setReceiptByPiId(map);
      } catch (err) {
        logger.warn('Receipts fetch error (non-fatal)', { error: String(err) });
      }
    } catch (err) {
      setMovementsFailed(true);
      logger.error('Wallet fetch error', { error: String(err) });
    }
  }, [userId, refreshUsdRate, loadHistory]);

  // Wallet v2 PR 4: open the receipt PDF via a fresh signed URL.
  const openReceipt = useCallback(async (storagePath: string, receiptNo: string) => {
    setOpeningReceipt(receiptNo);
    try {
      const url = await walletService.getReceiptSignedUrl(storagePath);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      logger.error('Receipt open failed', { error: String(err) });
      Toast.show({ type: 'error', text1: t('wallet.receipt_open_failed', { defaultValue: 'No pudimos abrir el comprobante' }) });
    } finally {
      setOpeningReceipt(null);
    }
  }, [t]);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    async function load() {
      setLoading(true);
      await fetchData();
      if (!cancelled) setLoading(false);
    }
    load();
    return () => { cancelled = true; };
  }, [userId, fetchData]);

  // Refetch whenever the Wallet tab regains focus. The common flow is
  // "user opens wallet/recharge or NETOPIA browser flow, completes
  // payment, taps back" — the wallet screen stays mounted in that case
  // and the [userId, fetchData] effect above does NOT re-run (fetchData
  // is a memoized callback whose deps don't change on focus). Without
  // this hook, the new recharge txn never appears in the Movimientos
  // list until the user pull-to-refreshes manually. Mirror of the
  // driver fix shipped in the same PR.
  // Track 2a: recover a recharge whose "Verificando…" poll was cut short by the
  // user leaving the app. We persist the pending intentId; on focus / app-resume
  // we re-check it ONCE (instant, non-blocking) and surface the settled result.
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
        await fetchData();
        Toast.show({
          type: 'success',
          text1: t('wallet.recharge_success', { defaultValue: '¡Recarga exitosa!' }),
          text2: `+${((intent.amount_cup ?? 0) - (intent.recovers_cup ?? 0)).toLocaleString()} TriciCoin`,
        });
      } else if (intent?.status === 'failed') {
        await clearPendingRecharge();
        Toast.show({
          type: 'error',
          text1: t('wallet.recharge_failed', { defaultValue: 'El pago no se completó' }),
          text2: `${t('wallet.before_paying_again')} ${translateNetopiaError(intent.error_message, t)}`, // the end is what large text cuts
        });
      } else if (intent?.status === 'refunded') {
        await clearPendingRecharge();
      }
      // pending / processing / created / absent → keep for the next focus/resume.
    } catch {
      /* keep the pending marker for the next attempt */
    } finally {
      recoveringRef.current = false;
    }
  }, [t, fetchData]);

  useFocusEffect(
    useCallback(() => {
      if (userId) {
        fetchData();
        void recoverPendingRecharge();
      }
    }, [userId, fetchData, recoverPendingRecharge])
  );

  // Also recover when the app returns to the foreground while already on this
  // tab (useFocusEffect doesn't re-fire without a focus change).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void recoverPendingRecharge();
    });
    return () => sub.remove();
  }, [recoverPendingRecharge]);

  // Cleanup poll on unmount
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  // Load more movements
  const loadMore = useCallback(async () => {
    if (!accountId || loadingMore || !history?.next) return;
    const seq = historySeqRef.current;
    const current = () => seq === historySeqRef.current;
    setLoadingMore(true);
    try {
      const page = await readHistory(accountId, filterRef.current, history.next, 1, current);
      if (current()) setHistory(withNextPage(history, page));
    } catch (err) {
      if (!current()) return;
      // The server changed the reader between two pages: from the start.
      if (historyErrorCode(err) === 'WALLET_HISTORY_RESTART') { void loadHistory(accountId); return; }
      logger.error('Error loading more transactions', { error: String(err) });
    } finally {
      if (current()) setLoadingMore(false);
    }
  }, [accountId, history, loadingMore, loadHistory]);

  // Stripe recharge for web (Expo web uses redirect flow — native uses payment sheet below)
  const submitRecharge = useCallback(async () => {
    if (!userId) return;
    Toast.show({ type: 'info', text1: t('wallet.recharge_web_hint', { defaultValue: 'Usa la versión web (tricigo.com/wallet) para recargar con tarjeta' }) });
  }, [t, userId]);

  // Login required
  if (!userId) {
    return (
      <Screen bg="cuban" padded edges={screenEdges}>
        <View className="flex-1 justify-center items-center">
          <Text variant="body" color="secondary">{t('auth.login_required', { defaultValue: 'Inicia sesión para ver tu saldo TriciCoin' })}</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="cuban" padded edges={screenEdges}>
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="pt-4 pb-8">
          {/* ─── Balance Card ─── */}
          <View className="rounded-2xl p-5 mb-6" style={{ background: 'linear-gradient(135deg, #FF4D00, #FF8A5C)' } as any}>
            <View className="flex-row items-center gap-2.5 mb-3">
              <Image source={tricoinLogo} style={{ width: 40, height: 40 }} resizeMode="contain" />
              <Text variant="h4" className="font-semibold" style={{ color: '#fff' }}>{t('wallet.title', { defaultValue: 'TriciCoin' })}</Text>
            </View>
            <Text variant="caption" className="mb-1" style={{ color: 'rgba(255,255,255,0.7)' }}>
              {t('wallet.available_balance', { defaultValue: 'Saldo disponible' })}
            </Text>
            {/* Closed-loop ride credit: the primary balance is shown in
                credit units (formatTriciCoin), never as a USD amount. */}
            <View className="flex-row items-center gap-2 mb-1">
              <Image source={tricoinSmall} style={{ width: 28, height: 28 }} resizeMode="contain" />
              <Text variant="h2" className="font-bold" style={{ color: '#fff' }}>
                {loading ? '...' : formatTriciCoin(balance.available)}
              </Text>
            </View>
            {balance.held > 0 && (
              <Text variant="caption" className="mt-2" style={{ color: 'rgba(255,255,255,0.5)' }}>
                {t('wallet.held_balance', { defaultValue: 'En retención' })}: {formatTriciCoin(balance.held)}
              </Text>
            )}
          </View>

          {/* Wallet v2 phase 2: one-time migration announcement on web. */}
          {!migrationBannerDismissed && balance.availableUsdCents != null && (
            <WalletMigrationBanner
              bonusPct={balance.migrationBonusPct ?? 0}
              card="tricicoin"
              onDismiss={dismissWebMigrationBanner}
            />
          )}

          {/* ─── Filter Tabs ─── */}
          <Text variant="h4" className="mb-2">
            {t('wallet.history', { defaultValue: 'Historial' })}
          </Text>
          <OpenedGift lookup={openedGift} accountId={accountId} />
          {!filtersOff && <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-4">
            <View className="flex-row gap-2">
              {FILTERS.map(({ key, labelKey, label }) => ({ key, label: t(labelKey, { defaultValue: label }) })).map((opt) => (
                <Pressable
                  key={opt.key}
                  onPress={() => selectFilter(opt.key)}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                  className={`px-4 py-2 rounded-full border ${
                    activeFilter === opt.key
                      ? 'bg-primary-500 border-primary-500'
                      : 'bg-neutral-50 dark:bg-cuban-dark-elev1 border-neutral-200 dark:border-cuban-dark-border'
                  }`}
                  accessibilityRole="radio"
                  accessibilityLabel={opt.label}
                  accessibilityState={{ selected: activeFilter === opt.key }}
                >
                  <Text
                    variant="caption"
                    color={activeFilter === opt.key ? 'inverse' : 'secondary'}
                    className="font-medium"
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>}

          {/* ─── Transaction List ─── */}
          {loading || (!history && !movementsFailed) ? (
            <View>
              <SkeletonListItem />
              <SkeletonListItem />
              <SkeletonListItem />
            </View>
          ) : movementsFailed && movements.length === 0 ? (
            <EmptyState
              icon="cloud-offline-outline"
              title={t('wallet.movements_load_failed')}
              description={t('wallet.movements_load_failed_desc')}
              action={{ label: t('retry'), onPress: () => { if (openedGift.failed) openedGift.retry(); void fetchData(); } }}
            />
          ) : movements.length === 0 && !history?.next ? (
            activeFilter !== 'all' ? (
              <EmptyState
                icon="filter-outline"
                title={t('wallet.no_results_title', { defaultValue: 'Sin resultados' })}
                description={t('wallet.no_results_desc', { defaultValue: 'No hay transacciones que coincidan con este filtro.' })}
                action={{
                  label: t('wallet.show_all', { defaultValue: 'Mostrar todos' }),
                  onPress: () => selectFilter('all'),
                }}
              />
            ) : (
              <EmptyState
                icon="receipt-outline"
                title={t('wallet.no_transactions', { defaultValue: 'No hay movimientos aún' })}
                description={t('wallet.no_transactions_first_desc', { defaultValue: 'Aquí verás tus recargas, regalos y pagos con TriciCoin. Los viajes en efectivo se ven en Mis viajes.' })}
                action={{
                  label: t('wallet.ride_history'),
                  onPress: () => router.push('/(tabs)/rides'),
                }}
              />
            )
          ) : (
            <View className="mb-6">
              {rateFromElToque
                && movements.some((movement) => movementUsd(movement, balance.availableUsdCents, exchangeRate) > 0) && (
                <RateSource color={colors.neutral[500]} style={{ marginBottom: 4 }} />
              )}
              {movements.map((movement) => {
                // The net of the transaction on this wallet, never 0 (00778).
                const amount = movement.net_amount;
                const isCredit = amount > 0;
                // TG-102: one rate per screen. The stamped migration rate priced the rows at
                // one rate while the balance used today's: every figure uses today's read.
                const usdEq = movementUsd(movement, balance.availableUsdCents, exchangeRate);
                // Wallet v2 PR 4: match this txn to a receipt via payment_intent_id.
                const receipt = movement.payment_intent_id ? receiptByPiId.get(movement.payment_intent_id) : null;
                const canDownload = !!receipt?.pdf_storage_path;
                const ride = linkedRides?.get(walletRideId(movement) ?? '');
                const paymentLabel = ridePaymentLabel(movement, ride, t);
                const title = movementTitle(movement, t);
                const note = movementNote(movement, title);
                const Row = ride ? Pressable : View;
                return (
                  <View key={movement.transaction_id} className="py-3 border-b border-neutral-100 dark:border-cuban-dark-border">
                    <Row
                      className="flex-row items-center"
                      {...(ride && {
                        accessibilityRole: 'link' as const,
                        onPress: () => router.push(`/ride/${ride.id}`),
                      })}
                    >
                      <View
                        style={{
                          width: 8, height: 8, borderRadius: 4, marginRight: 10,
                          backgroundColor: isCredit ? '#16a34a' : '#ef4444',
                        }}
                      />
                      <View className="flex-1">
                        <Text variant="bodySmall" numberOfLines={1}>
                          {title}
                        </Text>
                        {note && (
                          <Text variant="caption" color="tertiary" numberOfLines={movement.gift_note ? undefined : MOVEMENT_NOTE_LINES}>{note}</Text>
                        )}
                        {paymentLabel && (
                          <Text variant="caption" color="tertiary">{paymentLabel}</Text>
                        )}
                        <Text variant="caption" color="tertiary">{getRelativeDay(movement.created_at, t('today'), t('yesterday'))}</Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text
                          variant="body"
                          className={`font-semibold ${isCredit ? 'text-green-600 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}
                          style={{ fontVariant: ['tabular-nums'] }}
                        >
                          {isCredit ? '+' : '−'}{formatTriciCoin(Math.abs(amount))}
                        </Text>
                        {balance.availableUsdCents != null && (
                          movement.kind === 'fx' ? (
                            // FX rows preserve USD value by design — never show a USD gain/loss.
                            <Text variant="caption" color="tertiary">
                              {t('wallet.fx_usd_unchanged', { defaultValue: 'Valor en USD sin cambios' })}
                            </Text>
                          ) : usdEq > 0 && (
                            <Text variant="caption" color="tertiary" style={{ fontVariant: ['tabular-nums'] }}>
                              ≈ {isCredit ? '+' : '-'}{formatUSD(usdEq)}
                            </Text>
                          )
                        )}
                      </View>
                      {ride && <Ionicons name="chevron-forward" size={16} color={colors.neutral[500]} />}
                    </Row>
                    {canDownload && receipt && (
                      <Pressable
                        onPress={() => openReceipt(receipt.pdf_storage_path!, receipt.receipt_no)}
                        disabled={openingReceipt === receipt.receipt_no}
                        style={{ marginTop: 6, marginLeft: 18, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4 }}
                        accessibilityRole="button"
                        accessibilityLabel={t('wallet.download_receipt_aria', { defaultValue: 'Descargar comprobante {{no}}', no: receipt.receipt_no })}
                      >
                        <Ionicons name="download-outline" size={13} color={colors.brand.orange} />
                        <Text variant="caption" style={{ color: colors.brand.orange, fontWeight: '600' }}>
                          {openingReceipt === receipt.receipt_no
                            ? t('wallet.opening_receipt', { defaultValue: 'Abriendo…' })
                            : t('wallet.download_receipt', { defaultValue: 'Comprobante' })}{' '}
                          <Text variant="caption" style={{ color: colors.brand.orange, fontFamily: 'monospace' }}>{receipt.receipt_no}</Text>
                        </Text>
                      </Pressable>
                    )}
                  </View>
                );
              })}
              {history?.next && (
                <Pressable
                  onPress={loadMore}
                  accessibilityRole="button"
                  className="py-3 items-center"
                  disabled={loadingMore}
                >
                  {loadingMore ? (
                    <ActivityIndicator size="small" color={colors.primary[500]} />
                  ) : (
                    <Text variant="bodySmall" color="primary" className="font-medium">
                      {t('wallet.load_more', { defaultValue: 'Cargar más' })}
                    </Text>
                  )}
                </Pressable>
              )}
            </View>
          )}

          {/* ─── Recharge Section ─── */}
          <View className="bg-neutral-50 dark:bg-cuban-dark-elev1 rounded-2xl p-5 mb-6">
            <Text variant="h4" className="mb-1">
              {t('wallet.recharge_title', { defaultValue: 'Comprar TriciCoin' })}
            </Text>
            <Text variant="caption" color="tertiary" className="mb-4">
              {t('wallet.recharge_coming_soon', { defaultValue: 'Próximamente' })}
            </Text>
            <Button
              title={t('wallet.recharge', { defaultValue: 'Recargar' })}
              size="lg"
              fullWidth
              onPress={submitRecharge}
              variant="outline"
            />
            <Button
              title={t('wallet.gift', { defaultValue: 'Regalar' })}
              size="lg"
              fullWidth
              disabled={noGiftBalance}
              onPress={() => router.push('/wallet/gift')}
              variant="primary"
              className="mt-3"
            />
            {noGiftBalance && (
              <Text variant="bodySmall" color="secondary" className="mt-2">
                {t('wallet.gift_requires_balance', { defaultValue: 'Recarga TriciCoin para regalar.' })}
              </Text>
            )}
          </View>

        </View>
      </ScrollView>

    </Screen>
  );
}

function NativeWalletScreen() {
  const screenEdges = useTabScreenEdges('wallet');
  const { t } = useTranslation('common');
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const tokens = useTokens();
  const giftLabelColor = tokens.ink.primary;
  const { fontScale } = useWindowDimensions();
  // Each action asks for the room its label needs with the text of this phone, and the row wraps: with
  // large text they go one under the other, with the same width, and no word is broken in two.
  const quickActionBasis = QUICK_ACTION_LABEL_WIDTH * fontScale + 2 * QUICK_ACTION_STYLE.paddingHorizontal;
  const words = rowWords(fontScale);
  const disabledColors = buttonDisabledColors[isDark ? 'dark' : 'light'];
  const userId = useAuthStore((s) => s.user?.id);
  // NETOPIA card checkout: in-app WebView routed through the VPS CONNECT proxy
  // when enabled, else falls back to the system browser. See NetopiaCheckout.
  const { present: presentNetopiaCheckout, prewarm: prewarmNetopiaProxy, checkoutElement: netopiaCheckoutElement } =
    useNetopiaCheckout();

  // Orange-tinted balance card shadow and neutral transaction card shadows.
  const TABULAR: { fontVariant: ('tabular-nums')[] } = { fontVariant: ['tabular-nums'] };
  const HERO_SHADOW = {
    shadowColor: '#FF4D00',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: isDark ? 0.28 : 0.16,
    shadowRadius: 24,
    elevation: 12,
  };
  const CARD_SHADOW = {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.4 : 0.06,
    shadowRadius: 8,
    elevation: 2,
  };

  // Transaction icon comes from the shared walletTxnIcon(view) helper.

  const [balance, setBalance] = useState<{
    available: number;
    held: number;
    availableUsdCents: number | null;
    heldUsdCents: number | null;
    migrationRate: number | null;
    migrationBonusPct: number | null;
    anchorUsdCents: number | null;
    unbackedCup: number | null;
  }>(NO_BALANCE);
  const [accountId, setAccountId] = useState<string | null>(null);
  // What is loaded of the history for the chip that is chosen; null until it is read.
  const [history, setHistory] = useState<LoadedHistory | null>(null);
  const movements = history?.items ?? NO_MOVEMENTS;
  const linkedRides = useWalletRideLinks(userId && accountId ? `${userId}:${accountId}` : null, movements, walletService.getTransactionRides);
  /** "Este mes": the completed rides of the month, or null when it was not read (TG-122, D43). */
  const [month, setMonth] = useState<MonthRideValue | null>(null);
  const [loading, setLoading] = useState(true);
  // TG-150: what could be read. A read that failed is not a balance of 0 nor an
  // empty history: the balance is the last one read on this phone (`cached`) or
  // "—" (`unknown`), and the history says it could not be loaded.
  const [balanceKind, setBalanceKind] = useState<'unknown' | 'cached' | 'live'>('unknown');
  const noGiftBalance = balanceKind !== 'unknown' && balance.available <= 0;
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [activeFilter, setActiveFilter] = useState<WalletMovementFilter>('all');
  /** The server cannot filter (00778 not there): there are no chips to offer. */
  const [filtersOff, setFiltersOff] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Wallet v2 phase 2: dismissal state for the migration banner.
  const MIGRATION_BANNER_KEY = '@tricigo/wallet_v2_banner_dismissed';
  const [migrationBannerDismissed, setMigrationBannerDismissed] = useState(true); // default true to avoid flash
  useEffect(() => {
    AsyncStorage.getItem(MIGRATION_BANNER_KEY).then((v) => {
      setMigrationBannerDismissed(v === '1');
    });
  }, []);
  const dismissMigrationBanner = useCallback(() => {
    setMigrationBannerDismissed(true);
    AsyncStorage.setItem(MIGRATION_BANNER_KEY, '1').catch(() => { /* best-effort */ });
  }, []);

  // U3.4: Count-up animation for balance after recharge
  const [displayBalance, setDisplayBalance] = useState(0);
  const prevBalanceRef = useRef(0);

  useEffect(() => {
    if (balance?.available == null) return;

    const prev = prevBalanceRef.current;
    const next = balance.available;

    // Record the new baseline BEFORE the early return below. The cleanup
    // `return` used to sit inside the count-up branch, which made this
    // assignment unreachable on exactly the path that needs it: after the
    // first animated increase the ref stayed frozen at the pre-recharge
    // value, so the SECOND recharge animated from that stale figure. With
    // 100 → 200 → 300 the hero visibly dropped from 200 back to 100 and
    // climbed to 300 — a balance the user never had, rendered as fact in
    // the primary figure (and in the USD subtitle derived from it).
    prevBalanceRef.current = next;

    if (next > prev && prev > 0) {
      // Count up animation
      const diff = next - prev;
      const steps = 20;
      const stepTime = 50; // 1s total
      let step = 0;
      const interval = setInterval(() => {
        step++;
        setDisplayBalance(Math.round(prev + (diff * step / steps)));
        if (step >= steps) {
          clearInterval(interval);
          setDisplayBalance(next);
        }
      }, stepTime);
      return () => clearInterval(interval);
    }

    setDisplayBalance(next);
  }, [balance?.available]);

  // Recharge state — amount is in USD now (min 20 per business rules)
  const [rechargeSheetVisible, setRechargeSheetVisible] = useState(false);
  const [rechargeAmount, setRechargeAmount] = useState('20');
  const [rechargeSubmitting, setRechargeSubmitting] = useState(false);
  // TG-491: starts with the country of the phone the account confirmed; the card can be from another one.
  const { country: cardCountry, choose: chooseCardCountry, payment: cardCountryPayment, refused: refusedCardCountry, changed: cardCountryChanged } = useCardCountry(userId, authService.getConfirmedPhone, authService.onSessionChange, rechargeSubmitting);
  const [choosingCountry, setChoosingCountry] = useState(false);
  const [countryMissing, setCountryMissing] = useState(false);
  const rechargeListRef = useRef<ScrollView>(null);
  const rechargeFormRef = useRef<View>(null);
  const cardCountryRef = useRef<View>(null);
  const shortfallRef = useRef<View>(null);
  // How far down the form is, and where it was left to choose the country: it comes back there.
  const rechargeFormTop = useRef(0);
  const [rechargeFormLeftAt, setRechargeFormLeftAt] = useState(0);
  const openCountries = useCallback(() => {
    setRechargeFormLeftAt(rechargeFormTop.current);
    setChoosingCountry(true);
  }, []);
  // TriciCoin that come out of the next recharge, to cover one that was returned after it was spent (TG-493).
  const [shortfall, setShortfall] = useState(0);
  // Counts the readings: only the last one is shown, and none after an answer of the server that says it.
  const shortfallReadRef = useRef(0);
  const [shortfallAsked, setShortfallAsked] = useState(false);
  // The rate of the last answer of the server, if the one read here was another or could not be read.
  const [quotedRate, setQuotedRate] = useState<number | null>(null);
  // Full-screen "redirecting to secure payment" overlay shown during the gap
  // between tapping Pay and the payment surface appearing (createRechargeIntent
  // + proxy prewarm) — so the screen never goes blank. Hidden via present()'s
  // onOpen the instant the checkout/browser opens.
  const [preparingPayment, setPreparingPayment] = useState(false);
  /** The top-up arrived: the mark shows for a moment over the wallet (TG-457). */
  const [recharged, setRecharged] = useState(false);

  // Processing guard to prevent double-submit across all wallet actions
  const [isProcessing, setIsProcessing] = useState(false);

  const [exchangeRate, refreshUsdRate, rateFromElToque] = useWalletExchangeRate(userId, exchangeRateService.getConfirmedRate);

  // Wallet v2 PR 4: receipt index by payment_intent_id.
  const [receiptByPiId, setReceiptByPiId] = useState<Map<string, { receipt_no: string; pdf_storage_path: string | null }>>(new Map());
  const [openingReceipt, setOpeningReceipt] = useState<string | null>(null);

  // What was loaded for each chip: going back to one shows it at once, and a refresh that keeps
  // the pages on screen reads as many again.
  const historiesRef = useRef<Partial<Record<WalletMovementFilter, LoadedHistory>>>({});
  const filterRef = useRef<WalletMovementFilter>('all');
  const accountIdRef = useRef<string | null>(null);
  const showHistory = useCallback((loaded: LoadedHistory) => {
    historiesRef.current[filterRef.current] = loaded;
    setHistory(loaded);
  }, []);
  /** The newest "next page" asked for: an older one no longer moves the spinner. */
  const moreSeqRef = useRef(0);
  // Results are written in the order the fetches started: an older one that
  // answers after a newer one (a refresh on focus next to a pull-to-refresh)
  // is dropped, but if the newer one fails the older one still counts.
  const fetchSeqRef = useRef(0);
  const appliedSeqRef = useRef({ balance: 0, movements: 0, historyOutcome: 0, receipts: 0, month: 0 });
  /** The newest fetch whose balance could not be read. */
  const failedBalanceRef = useRef(0);
  const queryGenerationRef = useRef(0);
  /** Times the connection came back while this screen was up. */
  const reconnectionsRef = useRef(0);
  const selectFilterRef = useRef<(filter: WalletMovementFilter) => void>(() => {});
  const fetchDataRef = useRef<(options?: { keepLoadedPages?: boolean; historyOnly?: boolean }) => Promise<void>>(async () => {});
  useEffect(() => {
    queryGenerationRef.current++;
    // Another account starts from nothing: not the previous one's balance or
    // movements, not even as the last ones known.
    appliedSeqRef.current = { balance: 0, movements: 0, historyOutcome: 0, receipts: 0, month: 0 };
    failedBalanceRef.current = 0;
    prevBalanceRef.current = 0;
    setBalanceKind('unknown');
    setBalance(NO_BALANCE);
    setAccountId(null);
    accountIdRef.current = null;
    historiesRef.current = {};
    filterRef.current = 'all';
    setActiveFilter('all');
    setHistory(null);
    setMonth(null);
    moreSeqRef.current++;
    setLoadingMore(false);
    setReceiptByPiId(new Map());
    setLoadFailed(false);
    // Nor the form that was open, with what the previous one owed (TG-493).
    setRechargeSheetVisible(false);
    setShortfall(0);
    setShortfallAsked(false);
    setQuotedRate(null);
    // Nor the payment they were making, nor the mark of one that arrived.
    setPreparingPayment(false);
    setRecharged(false);
    setRechargeSubmitting(false);
    setIsProcessing(false);
    return () => { queryGenerationRef.current++; };
  }, [userId]);

  // The last balance read on this phone (the home card keeps it), while there is
  // none from the server.
  const showLastBalance = useCallback(async () => {
    if (!userId) return;
    const generation = queryGenerationRef.current;
    const stored = await loadLastBalance(userId);
    if (!stored || generation !== queryGenerationRef.current || appliedSeqRef.current.balance > 0) return;
    setBalance({ ...NO_BALANCE, available: stored.available, anchorUsdCents: stored.anchorUsdCents });
    setDisplayBalance(stored.available);
    setBalanceKind('cached');
  }, [userId]);

  // Fetch wallet data.
  // ensureAccount, balance, account, exchange rate have no dependencies
  // on each other — batch them into one wave. Only the history
  // blocks on account.id, so it runs after.
  // `keepLoadedPages` re-reads every page of movements already on screen
  // instead of cutting the list back to the first one. `historyOnly` (a chip)
  // reads just the history, when the account is known.
  const fetchData = useCallback(async (options?: { keepLoadedPages?: boolean; historyOnly?: boolean }) => {
    if (!userId) return;
    const known = options?.historyOnly ? accountIdRef.current : null;
    if (!known) refreshUsdRate();
    const generation = queryGenerationRef.current;
    const reconnections = reconnectionsRef.current;
    const stored = beginBalanceRead(userId);
    const seq = ++fetchSeqRef.current;
    // TG-450: an older successful read can still supply useful rows, but it
    // cannot clear a newer failure. Pagination and receipts do not decide
    // whether the full history is up to date.
    let pages = 0;
    let filter = filterRef.current;
    const loadedPages = () => Math.min(historiesRef.current[filter]?.pages ?? 1, HISTORY_MAX_PAGES);
    const coversLoadedPages = () => !options?.keepLoadedPages || pages >= loadedPages();
    // A chip chosen meanwhile has its own read: this one says nothing of it.
    const current = () => generation === queryGenerationRef.current && filter === filterRef.current;
    const takes = (part: keyof typeof appliedSeqRef.current) => {
      if (generation !== queryGenerationRef.current || seq <= appliedSeqRef.current[part]) return false;
      appliedSeqRef.current[part] = seq;
      return true;
    };
    // It decides nothing else: without it "Este mes" is not shown.
    if (!known) {
      void walletService.getMonthRideValue()
        .then((value) => { if (takes('month')) setMonth(value); })
        .catch((err) => logger.warn('Rides of the month not read', { error: String(err) }));
    }
    try {
      let account = known;
      if (!account) {
        const [, balanceData, row] = await Promise.all([
          walletService.ensureAccount(userId),
          walletService.getBalance(userId),
          walletService.getAccount(userId),
        ]);
        account = row?.id ?? null;
        if (takes('balance')) {
          setBalance(balanceData);
          // The figure counts up from one balance to the next; the first one is
          // just shown, without passing through 0.
          if (prevBalanceRef.current === 0) setDisplayBalance(balanceData.available);
          // An answer from before a read that failed is the last one known, not the one of now.
          setBalanceKind(seq < failedBalanceRef.current ? 'cached' : 'live');
          void stored.save(balanceData);
          setAccountId(account);
          accountIdRef.current = account;
        }
      }

      if (account) {
        filter = filterRef.current;
        pages = options?.keepLoadedPages ? loadedPages() : 1;
        const loaded = await readHistory(account, filter, null, pages, current);
        // Pagination may have completed since this quiet read started. An
        // incomplete replacement must not consume the applied sequence either.
        if (current() && coversLoadedPages() && takes('movements')) {
          if (takes('historyOutcome')) setLoadFailed(false);
          showHistory({ items: loaded.items, next: loaded.next, pages: loaded.pages });
          setFiltersOff(loaded.degraded);
        }
      } else if (takes('historyOutcome')) {
        // A balance alone cannot confirm an empty list.
        setLoadFailed(true);
      }
      if (known) return;

      // Wallet v2 PR 4: load user receipts for the download button.
      try {
        const receipts = await walletService.getReceipts(userId, 100);
        if (!takes('receipts')) return;
        const map = new Map<string, { receipt_no: string; pdf_storage_path: string | null }>();
        for (const r of receipts) {
          map.set(r.payment_intent_id, { receipt_no: r.receipt_no, pdf_storage_path: r.pdf_storage_path });
        }
        setReceiptByPiId(map);
      } catch (err) {
        logger.warn('Receipts fetch error (non-fatal)', { error: String(err) });
      }
    } catch (err) {
      logger.error('Error fetching wallet', { error: String(err) });
      if (generation !== queryGenerationRef.current) return;
      const balanceFailed = !known && !pages;
      if (balanceFailed) failedBalanceRef.current = Math.max(failedBalanceRef.current, seq);
      // The server cannot filter: back to "Todos", without chips.
      if (current() && filter !== 'all' && historyErrorCode(err) === 'WALLET_FILTER_UNAVAILABLE') {
        setFiltersOff(true);
        return selectFilterRef.current('all');
      }
      // The connection came back while this read was waiting: ask again now. Only
      // another reconnection would make the new one ask again.
      if (reconnections !== reconnectionsRef.current) return fetchDataRef.current(options);
      if (current() && (!pages || coversLoadedPages()) && takes('historyOutcome')) setLoadFailed(true);
      // Only the movements failed, or a newer read already answered.
      if (!balanceFailed || appliedSeqRef.current.balance >= seq) return;
      setBalanceKind((cur) => (cur === 'live' ? 'cached' : cur));
      await showLastBalance();
    }
  }, [userId, showLastBalance, showHistory, refreshUsdRate]);
  fetchDataRef.current = fetchData;

  // A chip: what was loaded for it shows at once, and it is read again. One never read shows that it
  // is being read, or that it cannot be when the phone is known to be offline.
  const selectFilter = useCallback((filter: WalletMovementFilter) => {
    if (filter === filterRef.current) return;
    filterRef.current = filter;
    setActiveFilter(filter);
    setHistory(historiesRef.current[filter] ?? null);
    setLoadFailed(!getOnlineStatus());
    moreSeqRef.current++;
    setLoadingMore(false);
    void fetchDataRef.current({ keepLoadedPages: true, historyOnly: true });
  }, []);
  selectFilterRef.current = selectFilter;

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    let cancelled = false;

    async function load() {
      setLoading(true);
      // Already known to be offline: say what is known now, not after the read
      // times out.
      if (!getOnlineStatus()) {
        await showLastBalance();
        if (cancelled) return;
        setLoadFailed(true);
        setLoading(false);
      }
      await fetchData();
      if (!cancelled) setLoading(false);
    }

    load();
    return () => { cancelled = true; };
  }, [userId, fetchData, showLastBalance]);

  // This is a tab and stays mounted: re-read the balance and the movements on
  // screen when it regains focus or the app returns to the foreground, so a
  // gift, a ride payment or a recharge shows without a pull-to-refresh (QA
  // R9-03). Quietly: the screen stays up while it loads.
  const mountingRef = useRef(true);
  const refreshOnFocus = useCallback(() => {
    // Only the mounting focus is redundant, not returns during the first load.
    if (mountingRef.current) return;
    void fetchData({ keepLoadedPages: true });
  }, [fetchData]);
  useRefreshOnFocus(refreshOnFocus);
  useEffect(() => {
    mountingRef.current = false;
    return () => { mountingRef.current = true; };
  }, []);

  // The connection came back with a read that had failed on screen. One still
  // waiting asks again by itself if it fails (reconnectionsRef).
  const online = useOnlineStatus();
  const wasOnlineRef = useRef(online);
  useEffect(() => {
    const cameBack = online && !wasOnlineRef.current;
    wasOnlineRef.current = online;
    if (cameBack) reconnectionsRef.current += 1;
    if (cameBack && loadFailed) void fetchData({ keepLoadedPages: true });
  }, [online, loadFailed, fetchData]);

  const openedGift = useOpenedGift(userId);

  const onRefresh = async () => {
    setRefreshing(true);
    if (openedGift.failed) openedGift.retry();
    await fetchData();
    setRefreshing(false);
  };

  // Load the next page on reaching the list end (infinite scroll).
  const loadMore = useCallback(async () => {
    // Not before the first page: an empty list asks for the next one at once, and
    // its empty answer, being newer, left the first page out (TG-150).
    const from = historiesRef.current[filterRef.current];
    if (!accountId || !from?.next || loadingMore) return;
    const filter = filterRef.current;
    const generation = queryGenerationRef.current;
    const seq = ++fetchSeqRef.current;
    const mine = ++moreSeqRef.current;
    const current = () => generation === queryGenerationRef.current && filter === filterRef.current;
    setLoadingMore(true);
    try {
      const page = await readHistory(accountId, filter, from.next, 1, current);
      // Pagination and replacements share the successful-response order. A
      // pending focus read of fewer pages cannot remove this completed page.
      if (!current() || seq <= appliedSeqRef.current.movements) return;
      // It goes in only right after the page before it: a pull-to-refresh that landed meanwhile
      // cut the list back to the first one, and the pages in between would be missing.
      const loaded = historiesRef.current[filter];
      if (!loaded || !sameCursor(loaded.next, from.next)) return;
      appliedSeqRef.current.movements = seq;
      showHistory(withNextPage(loaded, page));
    } catch (err) {
      // The server changed the reader between two pages: from the start.
      if (current() && historyErrorCode(err) === 'WALLET_HISTORY_RESTART') {
        void fetchDataRef.current({ historyOnly: true });
        return;
      }
      logger.error('Error loading more transactions', { error: String(err) });
    } finally {
      if (mine === moreSeqRef.current) setLoadingMore(false);
    }
  }, [accountId, loadingMore, showHistory]);

  // Recharge handlers
  const handleRecharge = () => {
    // Open with an amount chosen (QA R2-10): an empty field with a grey "20"
    // placeholder looked chosen while "Pagar con tarjeta" stayed disabled.
    setRechargeAmount(defaultRechargeAmountUsd(RECHARGE_PRESETS_USD, MIN_RECHARGE_USD));
    setCountryMissing(false);
    setChoosingCountry(false);
    rechargeFormTop.current = 0;
    setRechargeFormLeftAt(0);
    setShortfallAsked(false);
    setQuotedRate(null);
    const generation = queryGenerationRef.current;
    const read = ++shortfallReadRef.current;
    void paymentService.getRechargeShortfall().then((cup) => {
      if (cup !== null && read === shortfallReadRef.current && generation === queryGenerationRef.current) setShortfall(cup);
    });
    setRechargeSheetVisible(true);
  };

  const MAX_RECHARGE_CUP = RIDE_CONFIG.MAX_RECHARGE_AMOUNT;

  // RECARGA V2 limits — sourced from @tricigo/utils so client + server
  // (create-netopia-payment-intent EF) read from the same constants.
  const MIN_RECHARGE_USD = RECHARGE_LIMITS.customer.min;
  const MAX_RECHARGE_USD = RECHARGE_LIMITS.customer.max;

  // Wallet v2 PR 4: native receipt opener uses Linking.openURL (web build
  // never reaches NativeWalletScreen, so window.open is not needed here).
  // Declared BEFORE submitRecharge so the latter can pass it as a deps
  // (the success-step poll Toast uses it as the onPress handler).
  const openReceiptNative = useCallback(async (storagePath: string, receiptNo: string) => {
    setOpeningReceipt(receiptNo);
    try {
      const url = await walletService.getReceiptSignedUrl(storagePath);
      await Linking.openURL(url);
    } catch (err) {
      logger.error('Receipt open failed', { error: String(err) });
      Toast.show({ type: 'error', text1: t('wallet.receipt_open_failed', { defaultValue: 'No pudimos abrir el comprobante' }) });
    } finally {
      setOpeningReceipt(null);
    }
  }, [t]);

  // What the amount written brings, and what an earlier recharge left to cover takes of it (TG-493).
  // Null while the amount or the exchange rate is not known: then nothing is said, and the server does not open the payment.
  // With nothing left to cover, only after the server said that less arrives than what the sheet had said.
  const rechargeRate = quotedRate ?? exchangeRate;
  // One reading of what was typed for the button, the summary, the fee and the payment: "20,50" is 20.50.
  const { amountUsd: rechargeUsd, problem: rechargeProblem } = checkRechargeAmount(rechargeAmount, RECHARGE_LIMITS.customer);
  const shortfallSplit = (shortfall > 0 || shortfallAsked) && rechargeUsd !== null && isUsableUsdCupRate(rechargeRate)
    ? splitRechargeCup(Math.round(rechargeUsd * rechargeRate), shortfall) : null;

  // Post-2026-05-20 cutover: mobile recharge opens the web wallet,
  // where NETOPIA's hosted payment page runs. The native Stripe
  // PaymentSheet path was removed because (a) NETOPIA does not ship
  // a native SDK equivalent and (b) hosted-page redirect is the only
  // flow the merchant POS supports. The native app keeps the bottom
  // sheet for amount entry but hands off to the browser for the
  // actual payment step.
  const submitRecharge = useCallback(async () => {
    if (!userId) return;
    const usd = rechargeUsd;
    if (usd === null) {
      Toast.show({
        type: 'error',
        text1: t('wallet.invalid_amount', { defaultValue: 'Monto inválido' }),
      });
      return;
    }
    // Said under the field, with the sheet still open: NETOPIA needs it and nobody makes it up (TG-491).
    // The button is always in view and the field may not be: the form goes to it.
    if (!cardCountryPayment) {
      setCountryMissing(true);
      Keyboard.dismiss();
      scrollToView(rechargeListRef.current, rechargeFormRef.current, cardCountryRef.current);
      return;
    }

    // Somebody else can sign in while the server answers, the payment is open or its result is asked: it is not
    // theirs. It goes on in the server, and the person who paid sees it the next time they sign in.
    const generation = queryGenerationRef.current;
    const theirs = () => generation !== queryGenerationRef.current;
    setRechargeSheetVisible(false);
    setPreparingPayment(true);
    setIsProcessing(true);
    setRechargeSubmitting(true);
    try {
      // RECARGA V2: pass the NET USD amount. The edge function computes
      // the additive fee (3% min $0.50) and tells NETOPIA the full
      // charge. The wallet gets credited with `amountUsd × FX` in CUP.
      // PERF: mint the proxy creds in parallel with the intent creation
      // (both slow EF round-trips) so the checkout opens without the extra wait.
      const [result] = await Promise.all([
        paymentService.createRechargeIntent({
          provider: 'netopia',
          userId,
          amountUsd: usd,
          ...cardCountryPayment,
          shortfall: shortfallSplit ? { owedCup: shortfall, coversCup: shortfallSplit.covers, arrivesCup: shortfallSplit.arrives } : undefined,
          returnUrl: RETURN_URL_BASE,
        }),
        prewarmNetopiaProxy(),
      ]);
      if (theirs()) return;
      if (!result.redirectUrl) {
        throw new Error(t('wallet.recharge_no_url', { defaultValue: 'El procesador no devolvió URL de pago' }));
      }

      // 2. Open the hosted page in the in-app NETOPIA checkout WebView, routed
      //    through the VPS CONNECT proxy when enabled (else it falls back to
      //    WebBrowser — the exact pre-existing behavior). Resolves when NETOPIA
      //    redirects back to RETURN_URL_BASE (or the user closes the sheet).
      await presentNetopiaCheckout({
        account: userId,
        url: result.redirectUrl,
        returnUrlBase: RETURN_URL_BASE,
        intentId: result.intentId,
        amountUsd: usd,
        // Drop the "redirecting to secure payment" overlay the instant the
        // checkout surface (WebView modal or browser fallback) appears.
        onOpen: () => { if (!theirs()) setPreparingPayment(false); },
      });
      if (theirs()) return;

      // 3. ALWAYS poll the intent — browser dismissal type is NOT a
      //    reliable success/cancel signal. If the universal link fails
      //    to open the app, the user closes the browser manually and
      //    we get `dismiss`/`cancel` even though NETOPIA already
      //    processed the IPN. The DB is the source of truth.
      //    (Same fix as driver in apps/driver/app/wallet/recharge.tsx.)
      Toast.show({
        type: 'info',
        text1: t('wallet.processing_recharge', { defaultValue: 'Verificando tu pago…' }),
      });
      // 30×2s ≈ 60s — covers a 3-D Secure OTP-by-SMS on a slow Cuban link.
      const final = await paymentService.pollIntentStatus(result.intentId, 30, 2000);
      if (theirs()) return;
      if (final.status === 'completed') {
        void clearPendingRecharge();
        Toast.show({
          type: 'success',
          text1: t('wallet.recharge_success', { defaultValue: '¡Recarga exitosa!' }),
          text2: `+${(result.amountCupCredited - (final.recovers_cup ?? 0)).toLocaleString()} TriciCoin`,
        });
        setRecharged(true);
        await fetchData();
        // RECARGA V2 PARITY: the receipt PDF is generated async by the
        // webhook (~5-10s after the intent settles). Poll wallet_receipts
        // for up to ~12s; once we see the row, splice it into the inline
        // map (so the historial row immediately gets its download button)
        // and surface a tappable Toast so the user can open the PDF in
        // one tap without scrolling to the new txn.
        void (async () => {
          for (let i = 0; i < 6; i++) {
            await new Promise((r) => setTimeout(r, 2000));
            if (theirs()) return;
            try {
              const receipts = await walletService.getReceipts(userId, 5);
              if (theirs()) return;
              const found = receipts.find(
                (r) => r.payment_intent_id === result.intentId && r.pdf_storage_path,
              );
              if (found?.pdf_storage_path) {
                // Newer than any read of the receipts still in flight: a
                // refresh on focus that read them before the PDF existed must
                // not answer over this and hide "Comprobante".
                appliedSeqRef.current.receipts = ++fetchSeqRef.current;
                setReceiptByPiId((prev) => {
                  const next = new Map(prev);
                  next.set(found.payment_intent_id, {
                    receipt_no: found.receipt_no,
                    pdf_storage_path: found.pdf_storage_path,
                  });
                  return next;
                });
                Toast.show({
                  type: 'success',
                  text1: t('wallet.recharge_receipt_ready', {
                    defaultValue: 'Comprobante listo',
                  }),
                  text2: t('wallet.tap_to_view_receipt', {
                    defaultValue: 'Toca para ver el PDF',
                  }),
                  onPress: () => openReceiptNative(found.pdf_storage_path!, found.receipt_no),
                  visibilityTime: 8000,
                });
                return;
              }
            } catch {
              /* Non-fatal: user can still download from the txn list. */
            }
          }
        })();
      } else if (final.status === 'failed') {
        void clearPendingRecharge();
        Toast.show({
          type: 'error',
          text1: t('wallet.recharge_failed', { defaultValue: 'El pago no se completó' }),
          text2: `${t('wallet.before_paying_again')} ${translateNetopiaError(final.error_message, t)}`, // the end is what large text cuts
        });
      } else {
        // status='pending' / 'created' / 'processing' — webhook still in
        // flight (or user closed the browser before paying). Persist the
        // intentId so focus/app-resume can recover it (Track 2a); the push
        // notif also covers the final outcome. Show a soft "verifying" hint.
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
      if (theirs()) return;
      // iOS does not show a window while another one is closing: "Conectando con el pago seguro" fades in 300 ms.
      const reopen = () => setTimeout(() => { if (!theirs()) setRechargeSheetVisible(true); }, 350);
      // What comes out of it, or what arrives, is not what the sheet said (TG-493): it says it now, and the person decides.
      if (isRechargeShortfallNotShown(err)) {
        shortfallReadRef.current++;  // what was asked when the sheet opened is older than this answer
        setShortfall(err.owedCup);
        setQuotedRate(err.exchangeRate);
        setShortfallAsked(true);
        setRechargeFormLeftAt(0);
        reopen();
        return;
      }
      // The country the sheet had is not the one of the phone any more: the sheet comes back with it, or asks for it.
      if (isBillingCountryNeeded(err)) {
        refusedCardCountry(err.country);
        setCountryMissing(true);
        reopen();
        return;
      }
      logger.error('netopia_recharge_failed', { error: String(err) });
      // A card paid from Cuba: the function's own text is English, and a toast shows one line,
      // so the reason and where a relative can pay go in a dialog.
      if (isCardRegionRefusal(err)) {
        Alert.alert(t('wallet.recharge_failed'), t('wallet.recharge_error_region'));
      } else {
        Toast.show({ type: 'error', text1: getErrorMessage(err, t) });
      }
    } finally {
      if (!theirs()) {
        setPreparingPayment(false);
        setRechargeSubmitting(false);
        setIsProcessing(false);
      }
    }
  }, [userId, rechargeUsd, cardCountryPayment, refusedCardCountry, shortfall, shortfallSplit?.covers, shortfallSplit?.arrives, exchangeRate, t, fetchData, openReceiptNative, MAX_RECHARGE_USD, MIN_RECHARGE_USD]);
  const debouncedSubmitRecharge = useDebouncePress(submitRecharge, undefined, userId);

  // "Este mes" (D43): every completed ride, cash included, with its value. It is not what the person
  // spent: a shared or company ride counts whole. A ride with no stored fare leaves the total unknown.
  const monthRides = month?.ride_count ?? 0;
  const monthValue = month?.total_fare_cup ?? null;
  const monthLines = [
    { label: t('wallet.rides_count', { defaultValue: 'Viajes' }), value: String(monthRides) },
    ...(monthValue != null && monthRides > 0 ? [
      { label: t('wallet.month_value', { defaultValue: 'Valor de los viajes' }), value: formatCUP(monthValue) },
      { label: t('wallet.month_average', { defaultValue: 'Promedio por viaje' }), value: formatCUP(monthValue / monthRides) },
    ] : []),
  ];

  const renderMovement = ({ item, index }: { item: WalletMovement; index: number }) => {
    // The net of the transaction on this wallet, never 0 (00778).
    const amount = item.net_amount;
    const isCredit = amount > 0;
    // TG-102: today's rate, the same read as the balance (one rate per screen).
    const usdEq = movementUsd(item, balance.availableUsdCents, exchangeRate);
    // Wallet v2 PR 4: only a recharge by card has a receipt.
    const receipt = item.payment_intent_id ? receiptByPiId.get(item.payment_intent_id) : null;
    const canDownload = !!receipt?.pdf_storage_path;
    const txColor = isCredit ? creditColor(isDark) : (isDark ? '#F87171' : '#DC2626');
    const ride = linkedRides?.get(walletRideId(item) ?? '');
    const paymentLabel = ridePaymentLabel(item, ride, t);
    const title = movementTitle(item, t);
    const note = movementNote(item, title);
    const Row = ride ? Pressable : View;
    const day = (
      <Text style={{ color: tokens.ink.secondary, fontSize: 12, marginTop: note ? 0 : 2, ...(note && ROW_WHOLE_LINE) }}>
        {getRelativeDay(item.created_at, t('today'), t('yesterday'))}
      </Text>
    );
    return (
      <AnimatedCard delay={Math.min(index * 60, 300)}>
        {/* Elevated transaction card (driver parity): icon-box by type, amount
            + optional USD caption right-aligned, receipt pill below. */}
        <View
          style={{
            marginBottom: 8,
            backgroundColor: tokens.bg.elev1,
            borderRadius: 14,
            ...CARD_SHADOW,
          }}
        >
          {/* The movement is one piece for a screen reader, and its receipt button is another. */}
          <Row
            style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 14 }}
            accessible
            {...(ride && {
              accessibilityRole: 'link' as const,
              onPress: () => router.push(`/ride/${ride.id}`),
            })}
          >
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                backgroundColor: `${txColor}1A`,
                alignItems: 'center',
                justifyContent: 'center',
                marginRight: 12,
              }}
            >
              <Ionicons name={walletTxnIcon(movementIconView(item)) as keyof typeof Ionicons.glyphMap} size={18} color={txColor} />
            </View>
            <View style={ROW_BODY}>
              <View style={words}>
                <Text
                  style={{ color: tokens.ink.primary, fontWeight: '600', fontSize: 14 }}
                >
                  {paymentLabel ?? title}
                </Text>
                {!note && day}
              </View>
              <View style={ROW_AMOUNT}>
                <Text style={{ color: txColor, fontWeight: '700', fontSize: 15, textAlign: 'right', ...TABULAR }}>
                  {isCredit ? '+' : '−'}{formatTriciCoin(Math.abs(amount))}
                </Text>
                {balance.availableUsdCents != null && (
                  item.kind === 'fx' ? (
                    // FX rows preserve USD value by design — never show a USD gain/loss.
                    <Text style={{ color: tokens.ink.secondary, fontSize: 11, marginTop: 2 }}>
                      {t('wallet.fx_usd_unchanged', { defaultValue: 'Valor en USD sin cambios' })}
                    </Text>
                  ) : usdEq > 0 && (
                    <Text style={{ color: tokens.ink.secondary, fontSize: 11, marginTop: 2, ...TABULAR }}>
                      ≈ {isCredit ? '+' : '-'}{formatUSD(usdEq)}
                    </Text>
                  )
                )}
              </View>
              {note && (
                <Text numberOfLines={movementNoteLines(fontScale)} style={{ ...ROW_WHOLE_LINE, color: tokens.ink.secondary, fontSize: 13 }}>
                  {note}
                </Text>
              )}
              {note && day}
            </View>
            {ride && <Ionicons name="chevron-forward" size={16} color={tokens.ink.secondary} />}
          </Row>
          {canDownload && receipt && (
            <Pressable
              onPress={() => openReceiptNative(receipt.pdf_storage_path!, receipt.receipt_no)}
              disabled={openingReceipt === receipt.receipt_no}
              // 44 points to the finger around a small pill: the space over it is the padding of the row.
              style={{ minHeight: 44, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 12, marginTop: -14 }}
              accessibilityRole="button"
              accessibilityLabel={t('wallet.download_receipt_aria', { defaultValue: 'Descargar comprobante {{no}}', no: receipt.receipt_no })}
            >
              {({ pressed }) => (
                <View
                  style={{
                    alignSelf: 'flex-start',
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: tokens.accent.warm,
                    borderRadius: 9999,
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    marginLeft: 52,
                    opacity: pressed ? 0.65 : 1,
                  }}
                >
                  <Ionicons
                    name={openingReceipt === receipt.receipt_no ? 'hourglass-outline' : 'document-text-outline'}
                    size={11}
                    color={ON_ORANGE}
                    style={{ marginRight: 4 }}
                  />
                  <Text style={{ color: ON_ORANGE, fontSize: 11, fontWeight: '700' }}>
                    {openingReceipt === receipt.receipt_no
                      ? t('wallet.opening_receipt', { defaultValue: 'Abriendo…' })
                      : `${t('wallet.download_receipt', { defaultValue: 'Comprobante' })} ${receipt.receipt_no}`}
                  </Text>
                </View>
              )}
            </Pressable>
          )}
        </View>
      </AnimatedCard>
    );
  };

  if (loading) {
    return (
      <Screen bg="cuban" padded edges={screenEdges}>
        <View className="pt-4 flex-1" style={{ backgroundColor: tokens.bg.paper }}>
          {/* Final-shape skeletons (driver parity): hero + CTA + tx rows. */}
          <View style={{ height: 160, borderRadius: 24, backgroundColor: tokens.bg.elev1, marginBottom: 16, ...HERO_SHADOW }} />
          <View style={{ height: 60, borderRadius: 20, backgroundColor: tokens.bg.elev1, marginBottom: 12, opacity: 0.6 }} />
          <View style={{ height: 48, borderRadius: 16, backgroundColor: tokens.bg.elev1, marginBottom: 24, opacity: 0.5 }} />
          {[0, 1, 2, 3].map((i) => (
            <View
              key={i}
              style={{ height: 72, borderRadius: 14, backgroundColor: tokens.bg.elev1, marginBottom: 8, opacity: 1 - i * 0.12, ...CARD_SHADOW }}
            />
          ))}
        </View>
      </Screen>
    );
  }

  // Hero balance display. TG-102 R1-01: the CUP balance is the source of truth, for the available
  // and the held part. balance_usd_cents is computed by the 00285 trigger at the wallet's
  // migration_rate, so it is never shown nor converted back: the dollars are the CUP amounts at
  // today's confirmed rate, the same read the movements use. With no rate, only CUP shows.
  const heroPrimary = balanceKind === 'unknown' ? '—' : formatTriciCoin(displayBalance);
  const heroNotice = balanceKind === 'cached'
    ? t('home.balance_last_known', { ns: 'rider', defaultValue: 'Último saldo conocido. No pudimos actualizarlo.' })
    : balanceKind === 'unknown'
      ? t('home.balance_unavailable', { ns: 'rider', defaultValue: 'Sin datos de saldo. Revisa tu conexión.' })
      : null;
  // TG-111: value the whole CUP balance at today's rate and label its protected part separately.
  // With no rate read the line is left out rather than priced at the constant.
  // While the figure counts up after a recharge, its protected part is not said: that one is of the
  // final balance, and could be more dollars than the figure next to it.
  const counting = displayBalance !== balance.available;
  const usd = isUsableUsdCupRate(exchangeRate)
    ? walletUsdBreakdown({
      balanceCup: displayBalance, usdCupRate: exchangeRate,
      anchorUsdCents: counting ? null : balance.anchorUsdCents, unbackedCup: balance.unbackedCup,
    })
    : null;
  // "≈ $0.00" says nothing (D34).
  const heroSubtitle = usd && usd.equivalentUsd >= 0.005 && `≈ ${formatUSD(usd.equivalentUsd)}${
    usd.allProtected
      ? ` · ${t('wallet.usd_protected_all', { ns: 'rider', defaultValue: 'con valor protegido' })}`
      : usd.protectedUsd != null
        ? ` · ${t('wallet.usd_protected_part', { ns: 'rider', amount: formatUSD(usd.protectedUsd), defaultValue: '{{amount}} con valor protegido' })}`
        : ''
  }`;
  const heroHasHeld = balance.held > 0;
  const heldUsd = isUsableUsdCupRate(exchangeRate) ? trcToUsd(balance.held, exchangeRate) : 0;
  // elTOQUE's terms ask to be named: once in the page, under the first dollars it prices (TG-489).
  // With no balance those are the held ones, or the ones of the movements.
  const rateSourceAt = !rateFromElToque ? null
    : balanceKind !== 'unknown' && heroSubtitle ? 'balance'
    : heldUsd >= 0.005 ? 'held'
    : movements.some((movement) => movementUsd(movement, balance.availableUsdCents, exchangeRate) > 0) ? 'movements'
    : null;
  const heroHeldText = heldUsd >= 0.005
    ? `${formatTriciCoin(balance.held)} ≈ ${formatUSD(heldUsd)}`
    : formatTriciCoin(balance.held);

  // One line per figure: in thirds of the screen "Valor de los viajes" took three lines
  // and its amount had to shrink.
  const monthCard = monthRides > 0 && (
    <View
      style={{
        backgroundColor: tokens.bg.elev1,
        borderRadius: 16,
        paddingHorizontal: 16,
        paddingVertical: 14,
        marginBottom: 24,
        ...CARD_SHADOW,
      }}
    >
      <Text variant="captionMono" style={{ color: tokens.ink.secondary, marginBottom: 6 }}>
        {t('wallet.this_month', { defaultValue: 'Este mes' })}
      </Text>
      {monthLines.map((line) => (
        <View
          key={line.label}
          testID="month-line"
          accessible
          style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12, paddingVertical: 5 }}
        >
          <Text style={{ color: tokens.ink.secondary, fontSize: 14 }}>{line.label}</Text>
          <Text style={{ color: tokens.ink.primary, fontSize: 15, fontWeight: '700', ...TABULAR }}>{line.value}</Text>
        </View>
      ))}
    </View>
  );
  // With nothing of the history to show, its notice goes first: under this card, "Reintentar" was below
  // the tab bar of a 360 x 800 phone. A chip that fails is already on screen, and nothing moves.
  const monthBelowNotice = loadFailed && movements.length === 0 && activeFilter === 'all';

  return (
    <View style={{ flex: 1 }}>
    {/* The margin is inside the list: a list cuts what goes out of it, and with the margin outside the
        shadows of the cards ended in a straight line on both sides. */}
    <Screen bg="cuban" padded={false} edges={screenEdges}>
      {netopiaCheckoutElement}
      <PaymentLoadingOverlay
        visible={preparingPayment}
        title={t('wallet.redirecting_secure', { defaultValue: 'Redirigiendo a pago seguro…' })}
        subtitle={t('wallet.redirecting_secure_hint', {
          defaultValue: 'Esto puede tardar unos segundos. No cierres la app.',
        })}
      />
      {/* Home-style layout: compact iOS-native header (h4 instead of
          large display), no big icon hero. The demo banner (~46px in
          demo builds) is non-blocking via SafeAreaView; no extra
          padding hack needed. */}
      <View
        className="pt-4 flex-1"
        style={{ backgroundColor: tokens.bg.paper }}
      >
        {/* iOS-style small title row — Inter h4 (20pt), aligned with the
            "RECIENTES" / "SERVICIOS" mono labels of the home. */}
        <View className="flex-row items-center justify-between" style={{ paddingHorizontal: GUTTER }}>
          <View className="flex-row items-center gap-2">
            <Image source={tricoinSmall} style={{ width: 26, height: 26 }} resizeMode="contain" />
            <Text style={{ color: tokens.ink.primary, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 }}>
              {t('wallet.title', { defaultValue: 'TriciCoin' })}
            </Text>
          </View>
        </View>

        <FlatList
          data={movements}
          // The balance card, actions, month stats and filters scroll with the
          // history: as a fixed block above the list they left the history a
          // strip at the bottom of a small phone (QA R8-02).
          ListHeaderComponent={
            <View>
              {/* Wallet v2 phase 2: one-time migration announcement (dismissible). */}
              {!migrationBannerDismissed && balance.availableUsdCents != null && (
                <WalletMigrationBanner
                  bonusPct={balance.migrationBonusPct ?? 0}
                  card="tricicoin"
                  onDismiss={dismissMigrationBanner}
                />
              )}

              {/* Premium hero — 3-layer (gradient base + orange glow + content) with
                  orange-tinted shadow, mirroring the driver wallet. Replaces the flat
                  balance card. heroPrimary/heroSubtitle replicate BalanceBadge's
                  USD/legacy display so there's no figure regression. */}
              <AnimatedCard delay={0}>
                <View style={{ borderRadius: 24, marginBottom: 16, ...HERO_SHADOW }}>
                  <View style={{ borderRadius: 24, overflow: 'hidden' }}>
                    <LinearGradient
                      colors={isDark ? ['#11172A', '#18203A'] : ['#FFFFFF', '#FFFBF5']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={StyleSheet.absoluteFillObject}
                    />
                    {/* The glow covers the whole card and reaches transparent inside
                        it: in a 180 px square it stopped at a straight edge (QA R8-07). */}
                    <LinearGradient
                      colors={[tokens.accent.orangeGlow, 'transparent']}
                      start={{ x: 1, y: 0 }}
                      end={{ x: 0.35, y: 0.8 }}
                      style={StyleSheet.absoluteFillObject}
                      pointerEvents="none"
                    />
                    <View style={{ padding: 24 }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          letterSpacing: 1.6,
                          color: tokens.ink.secondary,
                          textTransform: 'uppercase',
                          marginBottom: 10,
                        }}
                      >
                        {t('wallet.balance_label', { defaultValue: 'SALDO DISPONIBLE' })}
                      </Text>
                      <Text
                        style={{
                          fontFamily: 'Montserrat_800ExtraBold',
                          fontSize: 42,
                          letterSpacing: -1.2,
                          lineHeight: 48,
                          color: tokens.ink.primary,
                          ...TABULAR,
                        }}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                      >
                        {heroPrimary}
                      </Text>
                      {balanceKind !== 'unknown' && heroSubtitle && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
                          <View
                            style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tokens.accent.warm, marginRight: 8 }}
                          />
                          <Text style={{ fontSize: 15, fontWeight: '600', color: tokens.accent.warmText, ...TABULAR }}>
                            {heroSubtitle}
                          </Text>
                        </View>
                      )}
                      {rateSourceAt === 'balance' && <RateSource color={tokens.ink.secondary} style={{ marginTop: 4, marginLeft: 14 }} />}
                      {heroNotice && (
                        <Text
                          accessibilityLiveRegion="polite"
                          style={{ fontSize: 13, color: tokens.ink.secondary, marginTop: 8 }}
                        >
                          {heroNotice}
                        </Text>
                      )}
                      {heroHasHeld && (
                        <View
                          style={{
                            marginTop: 16,
                            alignSelf: 'flex-start',
                            flexDirection: 'row',
                            alignItems: 'center',
                            backgroundColor: tokens.accent.orangeGlow,
                            borderRadius: 9999,
                            paddingHorizontal: 12,
                            paddingVertical: 5,
                          }}
                        >
                          <Ionicons name="lock-closed" size={11} color={tokens.accent.orange} style={{ marginRight: 5 }} />
                          <Text style={{ color: tokens.accent.orange, fontSize: 12, fontWeight: '700', ...TABULAR }}>
                            {t('wallet.held', { defaultValue: 'Retenido' })}: {heroHeldText}
                          </Text>
                        </View>
                      )}
                      {rateSourceAt === 'held' && <RateSource color={tokens.ink.secondary} style={{ marginTop: 4, marginLeft: 12 }} />}
                    </View>
                  </View>
                </View>
              </AnimatedCard>

              <View style={{ alignSelf: 'stretch', marginBottom: noGiftBalance ? 8 : 24 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                  <Pressable
                    onPress={handleRecharge}
                    accessibilityRole="button"
                    accessibilityLabel={t('wallet.recharge')}
                    style={{
                      ...QUICK_ACTION_STYLE,
                      flexBasis: quickActionBasis,
                      backgroundColor: colors.brand.orange,
                    }}
                    android_ripple={{ color: tokens.line, foreground: true }}
                  >
                    {({ pressed }) => (
                      <View
                        style={{
                          alignItems: 'center',
                          transform: [{ scale: pressed ? QUICK_ACTION_PRESSED_SCALE : 1 }],
                        }}
                      >
                        <Ionicons name="add-circle" size={28} color={ON_ORANGE} />
                        <Text style={{ ...QUICK_ACTION_LABEL, color: ON_ORANGE }}>
                          {t('wallet.recharge')}
                        </Text>
                      </View>
                    )}
                  </Pressable>

                  <Pressable
                    onPress={() => router.push('/wallet/gift')}
                    disabled={noGiftBalance}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: noGiftBalance }}
                    accessibilityLabel={t('wallet.gift', { defaultValue: 'Regalar' })}
                    style={{
                      ...QUICK_ACTION_STYLE,
                      flexBasis: quickActionBasis,
                      // Switched off it has its own flat colour, as every disabled button: at 45 % its name did not read.
                      backgroundColor: noGiftBalance ? disabledColors.fill : tokens.bg.elev2,
                    }}
                    android_ripple={{ color: tokens.line, foreground: true }}
                  >
                    {({ pressed }) => (
                      <>
                        {pressed && <View style={{ ...QUICK_ACTION_PRESSED_FILL, backgroundColor: tokens.accent.orangeGlow }} />}
                        <View
                          style={{
                            alignItems: 'center',
                            transform: [{ scale: pressed ? QUICK_ACTION_PRESSED_SCALE : 1 }],
                          }}
                        >
                          <Ionicons name="gift" size={28} color={noGiftBalance ? disabledColors.label : pressed ? tokens.ink.primary : giftLabelColor} />
                          <Text style={{ ...QUICK_ACTION_LABEL, color: noGiftBalance ? disabledColors.label : pressed ? tokens.ink.primary : giftLabelColor }}>
                            {t('wallet.gift', { defaultValue: 'Regalar' })}
                          </Text>
                        </View>
                      </>
                    )}
                  </Pressable>
                </View>
              </View>
              {noGiftBalance && (
                <Text variant="bodySmall" style={{ color: tokens.ink.secondary, marginBottom: 24 }}>
                  {t('wallet.gift_requires_balance', { defaultValue: 'Recarga TriciCoin para regalar.' })}
                </Text>
              )}

              {!monthBelowNotice && monthCard}

              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
                <Text style={{ color: tokens.ink.primary, fontSize: 16, fontWeight: '700', letterSpacing: -0.2 }}>
                  {t('wallet.history', { defaultValue: 'Historial' })}
                </Text>
                <View style={{ flex: 1, height: 1, backgroundColor: tokens.line, marginLeft: 12 }} />
              </View>

              <OpenedGift lookup={openedGift} accountId={accountId} />

              {/* Filter chips — clean implementation that doesn't fight the
                  parent layout. Wrapping the ScrollView in a fixed-height
                  container is enough to prevent the FlatList sibling from
                  stretching it; no `items-start` / `self-start` / maxHeight
                  hacks needed. Each chip gets a fixed minHeight so the row
                  looks uniform regardless of which one is active. */}
              {!filtersOff && <View style={{ height: 40, marginBottom: 12 }}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  // To the edge of the screen: the last chip goes out of it, it is not cut before.
                  style={{ marginHorizontal: -GUTTER }}
                  contentContainerStyle={{ paddingHorizontal: GUTTER, alignItems: 'center' }}
                >
                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    {FILTERS.map(({ key, labelKey, label }) => ({ key, label: t(labelKey, { defaultValue: label }) })).map((opt) => (
                      <Pressable
                        key={opt.key}
                        onPress={() => { triggerSelection(); selectFilter(opt.key); }}
                        // HIG fix — extend the tap area on all 4 sides so the
                        // 36pt-tall chip becomes a 48pt+ effective target.
                        hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                        style={{
                          height: 36,
                          paddingHorizontal: 16,
                          borderRadius: 999,
                          borderWidth: 1,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor:
                            activeFilter === opt.key
                              ? tokens.accent.orange
                              : tokens.bg.elev1,
                          borderColor:
                            activeFilter === opt.key
                              ? tokens.accent.orange
                              : tokens.line,
                        }}
                        accessibilityRole="radio"
                        // a11y fix — VoiceOver was just announcing "radio button,
                        // selected/not selected" without distinguishing chips.
                        // Now each chip says its label ("Todos", "Recargas", etc.).
                        accessibilityLabel={opt.label}
                        accessibilityState={{ selected: activeFilter === opt.key }}
                      >
                        <Text
                          variant="caption"
                          style={{
                            fontWeight: '500',
                            color:
                              activeFilter === opt.key
                                ? ON_ORANGE
                                : tokens.ink.secondary,
                          }}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </ScrollView>
              </View>}
              {rateSourceAt === 'movements' && <RateSource color={tokens.ink.secondary} style={{ marginBottom: 8 }} />}
            </View>
          }
          style={{ flex: 1 }}
          // The space under the title is inside the list too: outside it, the list cut the shadow of the
          // balance card in a straight line above it (TG-514).
          contentContainerStyle={{ paddingHorizontal: GUTTER, paddingTop: 16, paddingBottom: 24 }}
          showsVerticalScrollIndicator={false}
          keyExtractor={(item) => item.transaction_id}
          renderItem={renderMovement}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator size="small" color={colors.brand.orange} style={{ paddingVertical: 16 }} />
            ) : null
          }
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.orange} />
          }
          ListEmptyComponent={
            // Only a genuinely empty history explains where cash rides appear.
            loadFailed ? (
              <>
                <View style={{ backgroundColor: tokens.bg.elev1, borderRadius: 14, padding: 14, marginBottom: 24, ...CARD_SHADOW }}>
                  <View style={{ flexDirection: 'row', columnGap: 10, marginBottom: 12 }}>
                    <Ionicons name="cloud-offline-outline" size={22} color={colors.brand.orange} />
                    <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
                      <Text style={{ color: tokens.ink.primary, fontSize: 15, fontWeight: '700' }}>
                        {t('wallet.movements_load_failed', { defaultValue: 'No pudimos cargar tus movimientos' })}
                      </Text>
                      <Text style={{ color: tokens.ink.secondary, fontSize: 13, marginTop: 2 }}>
                        {t('wallet.movements_load_failed_desc', { defaultValue: 'Revisa tu conexión e intenta de nuevo.' })}
                      </Text>
                    </View>
                  </View>
                  <Button title={t('retry', { defaultValue: 'Reintentar' })} fullWidth onPress={() => { void onRefresh(); }} />
                </View>
                {monthBelowNotice && monthCard}
              </>
            ) : !history ? (
              <View>
                {[0, 1, 2].map((i) => (
                  <View key={i} style={{ height: 72, borderRadius: 14, backgroundColor: tokens.bg.elev1, marginBottom: 8, opacity: 1 - i * 0.2 }} />
                ))}
              </View>
            ) : history.next ? (
              // Nothing to show yet, and more to read: that is not an empty history.
              <Button
                title={t('wallet.load_more', { defaultValue: 'Cargar más' })}
                variant="outline"
                fullWidth
                loading={loadingMore}
                onPress={() => { void loadMore(); }}
              />
            ) : activeFilter !== 'all' ? (
              <EmptyState
                icon="filter-outline"
                title={t('wallet.no_results_title', { defaultValue: 'Sin resultados' })}
                description={t('wallet.no_results_desc', { defaultValue: 'No hay transacciones que coincidan con este filtro.' })}
                action={{
                  label: t('wallet.show_all', { defaultValue: 'Mostrar todos' }),
                  onPress: () => selectFilter('all'),
                }}
              />
            ) : (
              <EmptyState
                icon="wallet-outline"
                title={t('wallet.no_transactions')}
                description={t('wallet.no_transactions_first_desc', { defaultValue: 'Aquí verás tus recargas, regalos y pagos con TriciCoin. Los viajes en efectivo se ven en Mis viajes.' })}
                action={{
                  label: t('wallet.ride_history'),
                  onPress: () => router.push('/(tabs)/rides'),
                }}
              />
            )
          }
        />
      </View>

      {/* Recharge BottomSheet */}
      <BottomSheet
        avoidKeyboard
        visible={rechargeSheetVisible}
        onClose={() => (choosingCountry ? setChoosingCountry(false) : setRechargeSheetVisible(false))}
        footer={choosingCountry ? null : (
          <View className="px-4">
            <RechargeShortfallSummary split={shortfallSplit} />
            <Button
              title={t('wallet.pay_with_card', { defaultValue: 'Pagar con tarjeta' })}
              size="lg"
              fullWidth
              onPress={debouncedSubmitRecharge}
              loading={rechargeSubmitting}
              disabled={isProcessing || rechargeUsd === null}
            />
          </View>
        )}
      >
        {/* A list of its own for each: with one for both, the countries opened as far down as the form
            was, and with large text their title and the field to search were above the edge. */}
        {choosingCountry ? (
          <ScrollView key="countries" testID="recharge-countries" style={SHEET_LIST} keyboardShouldPersistTaps="handled">
            <View className="px-4">
              <CardCountryPicker
                value={cardCountry}
                onChoose={(code) => { chooseCardCountry(code); setCountryMissing(false); setChoosingCountry(false); }}
                onCancel={() => setChoosingCountry(false)}
              />
            </View>
          </ScrollView>
        ) : (
        <ScrollView
          key="form"
          ref={rechargeListRef}
          testID="recharge-form"
          style={SHEET_LIST}
          keyboardShouldPersistTaps="handled"
          contentOffset={{ x: 0, y: rechargeFormLeftAt }}
          scrollEventThrottle={16}
          onScroll={(e) => { rechargeFormTop.current = e.nativeEvent.contentOffset.y; }}
        >
        <View ref={rechargeFormRef} collapsable={false} className="px-4">
          {/* Beside the title: over it, it took the place of the country on a phone 640 high. */}
          <View className="flex-row items-center mb-3" style={{ gap: 10 }}>
            <Image source={tricoinStack} style={{ width: 40, height: 40 }} resizeMode="contain" />
            <Text variant="h4" style={{ flex: 1 }}>{t('wallet.request_recharge')}</Text>
          </View>
          <Text variant="bodySmall" color="secondary" className="mb-3">
            {t('wallet.recharge_amount_usd', { defaultValue: 'Monto (USD)' })}
          </Text>
          {/* Recharge preset amounts — USD denominated */}
          <View className="flex-row flex-wrap mb-3" style={{ gap: 8 }}>
            {RECHARGE_PRESETS_USD.map((amount) => (
              <Pressable
                key={amount}
                onPress={() => setRechargeAmount(String(amount))}
                // Four in a row; with large text two, or "$100" broke between its digits.
                style={{ flexGrow: 1, minWidth: fontScale > 1.3 ? '45%' : '20%' }}
                className={`px-2 py-2 rounded-full items-center ${
                  rechargeAmount === String(amount)
                    ? 'bg-primary-500'
                    : 'bg-neutral-100 dark:bg-cuban-dark-elev1'
                }`}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  className={rechargeAmount === String(amount) ? 'font-semibold' : 'text-neutral-700 dark:text-neutral-300'}
                  style={rechargeAmount === String(amount) && { color: ON_ORANGE }}
                >
                  ${amount}
                </Text>
              </Pressable>
            ))}
          </View>
          <Input
            placeholder={t('wallet.recharge_other_amount', { defaultValue: 'Otro monto' })}
            value={rechargeAmount}
            onChangeText={setRechargeAmount}
            keyboardType="numeric"
          />
          {(() => {
            // RECARGA V2 preview — additive fee model.
            //   User picks NET USD ($X). Fee = MAX($X * 3%, $0.50) is
            //   added on top. The card is charged $X + fee. The wallet
            //   is credited with X × FX (in CUP). One source of truth
            //   for the math: @tricigo/utils → computeRecharge*Usd.
            if (rechargeProblem === 'empty') return null;
            // An amount that cannot be paid has no charge and brings nothing: only why.
            if (rechargeUsd === null) {
              return (
                <View className="bg-neutral-50 dark:bg-cuban-dark-elev1 rounded-lg p-3 mb-3">
                  <Text variant="caption" style={{ color: isDark ? '#fbbf24' : '#b45309', fontWeight: '600' }}>
                    {rechargeProblem === 'too_low'
                      ? t('wallet.recharge_min_warning', { defaultValue: 'Mínimo ${{min}} USD por recarga.', min: MIN_RECHARGE_USD })
                      : rechargeProblem === 'too_high'
                        ? t('wallet.recharge_max_warning', { defaultValue: 'Máximo ${{max}} USD por recarga.', max: MAX_RECHARGE_USD })
                        : t('wallet.invalid_amount', { defaultValue: 'Monto inválido' })}
                  </Text>
                </View>
              );
            }
            const fee = computeRechargeFeeUsd(rechargeUsd);
            const charge = computeRechargeChargeUsd(rechargeUsd);
            const cupCredited = isUsableUsdCupRate(rechargeRate) ? Math.round(rechargeUsd * rechargeRate) : null;
            return (
              <View className="bg-neutral-50 dark:bg-cuban-dark-elev1 rounded-lg p-3 mb-3">
                <Text variant="bodySmall" className="font-semibold" style={{ color: colors.brand.orange }}>
                  {t('wallet.recharge_preview_charge', {
                    defaultValue: 'Pagas ${{charge}} USD (incluye ${{fee}} de comisión)',
                    charge: charge.toFixed(2),
                    fee: fee.toFixed(2),
                  })}
                </Text>
                {cupCredited !== null && isUsableUsdCupRate(rechargeRate) && <Text variant="caption" color="secondary" style={{ marginTop: 4 }}>
                  {t('wallet.recharge_preview_credit', {
                    defaultValue: 'Acreditas {{cup}} TriciCoin (≈ {{cup}} CUP al cambio de hoy: {{rate}} CUP/USD)',
                    cup: cupCredited.toLocaleString(),
                    rate: Math.round(rechargeRate).toLocaleString(),
                  })}
                </Text>}
                {cupCredited !== null && rateFromElToque && (
                  <Text variant="caption" color="secondary" style={{ marginTop: 2 }}>
                    {t('wallet.rate_source', { defaultValue: 'Tasa informal de elTOQUE' })}
                  </Text>
                )}
              </View>
            );
          })()}
          {shortfall > 0 || shortfallSplit ? (
            <View
              ref={shortfallRef}
              testID="recharge-shortfall"
              collapsable={false}
              // The server was the first to know: the sheet opens again at what it had not said.
              onLayout={shortfallAsked ? () => scrollToView(rechargeListRef.current, rechargeFormRef.current, shortfallRef.current) : undefined}
            >
              <RechargeShortfallNotice owedCup={shortfall} split={shortfallSplit} asked={shortfallAsked} />
            </View>
          ) : null}
          <View ref={cardCountryRef} testID="recharge-country" collapsable={false}>
            <CardCountryField
              value={cardCountry}
              onPress={openCountries}
              error={!countryMissing ? null : !cardCountry ? t('wallet.card_country_required') : cardCountryChanged ? t('wallet.card_country_changed') : null}
            />
          </View>
          {/* Post-NETOPIA cutover: the banner is now always shown — the
              recharge flow always uses NETOPIA's in-app browser. The
              dark-mode color tip (isDark ? amber-300 : amber-700) was
              imported from PR #138's resolution of the previous Stripe
              version. */}
          <View className="bg-amber-50 dark:bg-amber-900/20 rounded-lg p-3 mb-3">
            {/* The payment functions refuse a card paid from Cuba (cf-ipcountry): say so before
                "Pagar con tarjeta", not after it. First here: on a phone 640 high its start still shows. */}
            <Text variant="caption" style={{ color: isDark ? '#fbbf24' : '#b45309' }}>
              {t('wallet.recharge_cuba_notice')}
            </Text>
            <Pressable
              accessibilityRole="link"
              onPress={() => { void Linking.openURL('https://tricigo.com/recargar'); }}
              hitSlop={8}
              style={{ marginTop: 4, alignSelf: 'flex-start' }}
            >
              <Text variant="caption" style={{ color: isDark ? '#fbbf24' : '#b45309', fontWeight: '700', textDecorationLine: 'underline' }}>
                {t('wallet.recharge_cuba_link')}
              </Text>
            </Pressable>
            <Text variant="caption" style={{ color: isDark ? '#fbbf24' : '#b45309', marginTop: 8 }}>
              {t('wallet.recharge_inapp_hint', {
                defaultValue: 'Pagas con tarjeta de forma segura sin salir de la app.',
              })}
            </Text>
          </View>
          <View style={{ marginBottom: 16 }}>
            <InPersonRecharge
              message={t('wallet.recharge_in_person_message')}
              textStyle={{ color: tokens.ink.secondary }}
              linkStyle={{ color: tokens.ink.primary, fontWeight: '700', textDecorationLine: 'underline' }}
            />
          </View>
          {/* Apple Guideline 3.1.1 defense: explicit disclaimer that wallet
              credit redeems only for physical transportation services. This
              keeps the wallet outside the "digital goods → IAP" requirement. */}
          <Text variant="caption" color="tertiary" className="mb-3 text-center">
            {t('wallet.physical_service_disclaimer', {
              defaultValue: 'El saldo se canjea exclusivamente por viajes físicos. No desbloquea contenido digital ni funciones premium dentro de la app.',
            })}
          </Text>
        </View>
        </ScrollView>
        )}
      </BottomSheet>

    </Screen>
      {recharged ? <SuccessOverlay title={t('wallet.recharge_success', { defaultValue: '¡Recarga exitosa!' })} onDone={() => setRecharged(false)} /> : null}
    </View>
  );
}

export default function WalletScreen() {
  if (Platform.OS === 'web') return <WebWalletScreen />;
  return <NativeWalletScreen />;
}
