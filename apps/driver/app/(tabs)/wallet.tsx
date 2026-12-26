// ============================================================
// Wallet driver — Cuban Modern premium redesign (post-PR #231)
//
// Visual layer: paleta cubanLight/cubanDark (warm cream + navy + gold),
// LinearGradient hero balance card con orange glow radial, CTA "Recargar
// wallet" con halo naranja + spring animation, StatCards Cuban-styled,
// stagger fade-in entrance, transactions con pill "Comprobante" gold.
//
// Lógica intacta: fetchData (post-00324 RPC fix), Toast on error,
// pagination, refresh, CSV export, receipt download, useColorScheme.
// Route /wallet/recharge (zona NETOPIA) intacta.
//
// Fuentes: Inter (cargado en _layout) + tabular-nums fontVariant para
// alineación numérica. BricolageGrotesque/JetBrainsMono no están
// cargadas en driver app — usamos Inter_800ExtraBold para hero monto.
// ============================================================

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  FlatList,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  Alert,
  Linking,
  Animated,
  Easing,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
} from 'react-native';
import { Motion } from '@tricigo/ui/motion';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { LinearGradient } from 'expo-linear-gradient';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { useTranslation } from '@tricigo/i18n';
import { walletService } from '@tricigo/api/services/wallet';
import { exchangeRateService } from '@tricigo/api/services/exchange-rate';
import { formatCUP, formatUSDWithCode, walletUsdBreakdown, isUsableUsdCupRate, useWalletExchangeRate, csvCell, cubaTimeZone, TRICICOIN_NAME, movementNote, movementNoteLines, walletTxnIcon, getErrorMessage } from '@tricigo/utils';
import { colors, cubanLight, cubanDark } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverWalletRides } from '@/hooks/useDriverWalletRides';
import { useAssistantEntry } from '@/hooks/useAssistant';
import { AssistantCard } from '@/components/assistant/AssistantEntry';
import { coveredTrips, useRecentCommission } from '@/hooks/useRecentCommission';
import { formatWalletMovementDate, walletRidePresentation } from '@/utils/walletRidePresentation';
import { readDriverMovements, movementView, type DriverMovement } from '@/utils/driverMovements';
import { MOVEMENT_ROW, MOVEMENT_ROW_AMOUNT, MOVEMENT_ROW_WHOLE_LINE, MOVEMENT_ROW_WORDS } from '@/utils/movementRow';
import type { WalletMovementCursor, WalletSummary } from '@tricigo/types';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';

const PAGE_SIZE = 20;

// Tabular-nums style for number alignment (CUP, USD totals)
const TABULAR: { fontVariant: ('tabular-nums')[] } = { fontVariant: ['tabular-nums'] };

export default function WalletScreen() {
  const userId = useAuthStore((s) => s.user?.id);
  return <WalletView key={userId} userId={userId} />;
}

function WalletView({ userId }: { userId?: string }) {
  const { t, i18n } = useTranslation('driver');
  const assistant = useAssistantEntry();
  const averageCommission = useRecentCommission();

  // Cuban Modern palette — warm cream light / navy profundo dark
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;

  // Quick-actions bar: each half gets an explicit px width (window - the 16px
  // horizontal inset on each side, split in two). The Pressables use a PLAIN
  // object style for width — a function-style array (`({pressed}) => [...]`)
  // silently drops layout props (width/flex) in this RN. See CLAUDE.md.
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const quickActionHalf = (windowWidth - 32) / 2;

  // RN-style shadows (cuban*.shadow.hero is CSS string syntax — not portable)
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
  // Unified neutral shadow for the Recargar+Regalar segmented bar (half warm /
  // half cool, so the elevation is neutral, not an orange halo).
  const QUICK_ACTIONS_SHADOW = {
    shadowColor: '#1A1414',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: isDark ? 0.4 : 0.16,
    shadowRadius: 14,
    elevation: 6,
  };

  const [summary, setSummary] = useState<WalletSummary | null>(null);
  const [{ accountId: transactionAccountId, rows: transactions }, setTransactionPage] = useState<{
    accountId: string | null;
    rows: DriverMovement[];
  }>({ accountId: null, rows: [] });
  const rides = useDriverWalletRides(userId, transactionAccountId, transactions);
  const [exchangeRate, refreshUsdRate, rateFromElToque] = useWalletExchangeRate(userId, exchangeRateService.getConfirmedRate);
  // 00444: USD anchor (cents) for the tricicoin wallet — the part of the balance
  // with a protected dollar value. Null until the anchor is set. unbacked_cup
  // (00446) is the rest of the balance: promos, bonuses, admin credits (TG-97).
  const [anchorUsdCents, setAnchorUsdCents] = useState<number | null>(null);
  const [unbackedCup, setUnbackedCup] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // Keep the continuation out of the focus effect dependencies.
  const continuation = useRef<{ accountId: string; cursor: WalletMovementCursor | null } | null>(null);
  const generation = useRef(0);
  const pending = useRef(false);
  const exportBusy = useRef(false);
  const focusSession = useRef<object | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [historyError, setHistoryError] = useState(false);

  // RECARGA V2 PARITY: map payment_intent_id → receipt metadata so we
  // can render a "Comprobante" pill on each tricicoin recharge txn.
  const [receiptByPiId, setReceiptByPiId] = useState<Map<string, {
    receipt_no: string;
    pdf_storage_path: string | null;
  }>>(new Map());
  const [openingReceipt, setOpeningReceipt] = useState<string | null>(null);

  const fetchData = useCallback(async (reset = false) => {
    if (!userId || (!reset && pending.current)) return;
    pending.current = true;
    const mine = ++generation.current;
    const current = () => generation.current === mine && useAuthStore.getState().user?.id === userId;
    refreshUsdRate();
    try {
      // 00300: single-wallet driver model → tricicoin es la única fuente.
      // 00444: also read the USD anchor to show the protected dollar value.
      const [summaryData, balanceData] = await Promise.all([
        walletService.getSummary(userId, 'tricicoin'),
        walletService.getBalance(userId, 'tricicoin').catch(() => null),
      ]);
      if (!current()) return;
      const accountId = summaryData.account_id;
      const previous = continuation.current;
      const restart = reset || previous?.accountId !== accountId;
      if (previous?.accountId !== accountId) {
        continuation.current = null;
        setTransactionPage({ accountId, rows: [] });
        setReceiptByPiId(new Map());
      }
      setSummary(summaryData);
      setAnchorUsdCents(balanceData?.anchorUsdCents ?? null);
      setUnbackedCup(balanceData?.unbackedCup ?? null);
      const cursor = restart ? null : previous?.cursor;
      if (!restart && !cursor) return;
      const page = accountId
        ? await readDriverMovements(accountId, PAGE_SIZE, cursor ?? null, current)
        : { rows: [], next: null };
      if (!page || !current()) return;
      continuation.current = accountId ? { accountId, cursor: page.next } : null;
      setTransactionPage(prev => {
        if (restart || prev.accountId !== accountId) return { accountId, rows: page.rows };
        const seen = new Set(prev.rows.map(tx => tx.id));
        return { accountId, rows: [...prev.rows, ...page.rows.filter(tx => !seen.has(tx.id))] };
      });
      setHasMore(page.next !== null);
      setHistoryError(false);

      // Best-effort receipt map (NETOPIA recharges → PDF link)
      if (reset) {
        try {
          const receipts = await walletService.getReceipts(userId, 100);
          const map = new Map<string, { receipt_no: string; pdf_storage_path: string | null }>();
          for (const r of receipts) {
            map.set(r.payment_intent_id, {
              receipt_no: r.receipt_no,
              pdf_storage_path: r.pdf_storage_path,
            });
          }
          if (current()) setReceiptByPiId(map);
        } catch {
          // Non-fatal
        }
      }
    } catch (err) {
      if (!current()) return;
      setHistoryError(true);
      console.error('[Wallet] fetchData error:', err);
      Toast.show({
        type: 'error',
        text1: t('wallet.fetch_error', { defaultValue: 'Error al cargar saldo' }),
        text2: getErrorMessage(err),
        visibilityTime: 4500,
      });
    } finally {
      if (current()) {
        pending.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [userId, t, refreshUsdRate]);

  // The initial focus also performs the first read.
  useFocusEffect(
    useCallback(() => {
      focusSession.current = {};
      fetchData(true);
      return () => {
        focusSession.current = null;
        generation.current++;
        pending.current = false;
      };
    }, [fetchData])
  );

  const handleRefresh = () => {
    setRefreshing(true);
    fetchData(true);
  };

  const handleLoadMore = () => {
    if (focusSession.current && hasMore && !loading && !historyError) fetchData(false);
  };

  const openReceiptNative = useCallback(async (storagePath: string, receiptNo: string) => {
    setOpeningReceipt(receiptNo);
    try {
      const url = await walletService.getReceiptSignedUrl(storagePath);
      await Linking.openURL(url);
    } catch (err) {
      console.error('Receipt open failed:', err);
      Toast.show({
        type: 'error',
        text1: t('wallet.receipt_open_failed', { defaultValue: 'No pudimos abrir el comprobante' }),
      });
    } finally {
      setOpeningReceipt(null);
    }
  }, [t]);

  const canExport = !!summary?.account_id && transactionAccountId === summary.account_id && !historyError;
  const handleExportCSV = async () => {
    if (exportBusy.current) return;
    if (!summary?.account_id) {
      Alert.alert(
        t('common.error', { defaultValue: 'Error' }),
        t('wallet.export_no_account', { defaultValue: 'No hay cuenta para exportar' }),
      );
      return;
    }
    const accountId = summary.account_id;
    const session = focusSession.current;
    const current = () => session !== null && focusSession.current === session
      && useAuthStore.getState().user?.id === userId
      && continuation.current?.accountId === accountId;
    exportBusy.current = true;
    try {
      const page = await readDriverMovements(accountId, 1000, null, current);
      if (!page || !current()) return;
      const { rows } = page;
      if (!rows.length) {
        Alert.alert(
          t('wallet.export_empty_title', { defaultValue: 'Nada para exportar' }),
          t('wallet.export_empty', { defaultValue: 'Aún no tienes transacciones.' }),
        );
        return;
      }
      const locale = i18n.language;
      const header = [
        t('wallet.csv_date'),
        t('wallet.csv_type'),
        t('wallet.csv_description'),
        `${t('wallet.csv_amount')} (${TRICICOIN_NAME})`,
        `${t('wallet.csv_balance')} (${TRICICOIN_NAME})`,
      ];
      // Keep the existing five columns. The movement reader does not disclose
      // per-leg balances. Never substitute the current balance.
      const csv = [header, ...rows.map(row => {
        const label = driverTxLabel(movementView(row));
        return [
          new Date(row.created_at).toLocaleString(locale, { timeZone: cubaTimeZone(row.created_at) }),
          label, movementNote(row, label) ?? '', row.net_amount, '',
        ];
      })].map(line => line.map(csvCell).join(',')).join('\n');
      const cacheDir = FileSystem.cacheDirectory;
      if (!cacheDir) {
        Alert.alert(
          t('common.error', { defaultValue: 'Error' }),
          t('common.storage_unavailable', { defaultValue: 'No se puede acceder al almacenamiento' }),
        );
        return;
      }
      const today = new Date().toISOString().slice(0, 10);
      const fileUri = `${cacheDir}tricigo-wallet-${today}-${Date.now()}.csv`;
      await FileSystem.writeAsStringAsync(fileUri, csv, { encoding: FileSystem.EncodingType.UTF8 });
      if (!current()) return;
      await Sharing.shareAsync(fileUri, { mimeType: 'text/csv', dialogTitle: t('wallet.export_dialog_title', { defaultValue: 'Exportar movimientos' }) });
    } catch (err) {
      if (!current()) return;
      console.error('Error exporting wallet CSV:', err);
      Alert.alert(
        t('common.error', { defaultValue: 'Error' }),
        t('wallet.export_failed', { defaultValue: 'No se pudo exportar el CSV' }),
      );
    } finally {
      exportBusy.current = false;
    }
  };

  // Label from the shared classifier kind (fixes "Transferencia enviada" on a
  // received gift, and tips that leaked through as "Ajuste"). Icons come from
  // the shared walletTxnIcon(view) helper.
  const driverTxLabel = (view: { kind: string; isCredit: boolean; giftReversal: boolean }): string => {
    if (view.giftReversal) return t('common:wallet.txn_gift_reversal', { defaultValue: 'Regalo revertido' });
    switch (view.kind) {
      case 'recharge': return t('earnings.tx_recharge', { defaultValue: 'Recarga' });
      case 'ride':
        return view.isCredit
          ? t('earnings.tx_ride_earning', { defaultValue: 'Ingreso por viaje' })
          : t('earnings.tx_ride_payment', { defaultValue: 'Pago de viaje' });
      case 'commission': return t('earnings.tx_commission', { defaultValue: 'Comisión' });
      case 'gift':
      case 'transfer':
        return view.isCredit
          ? t('earnings.tx_gift_received', { defaultValue: 'Regalo recibido' })
          : t('earnings.tx_gift_sent', { defaultValue: 'Regalo enviado' });
      case 'tip':
        return view.isCredit
          ? t('earnings.tx_tip_received', { defaultValue: 'Propina recibida' })
          : t('earnings.tx_tip_sent', { defaultValue: 'Propina enviada' });
      case 'penalty': return t('earnings.tx_penalty', { defaultValue: 'Penalización' });
      case 'bonus': return t('earnings.tx_bonus', { defaultValue: 'Bono' });
      case 'refund': return t('earnings.tx_refund', { defaultValue: 'Reembolso' });
      case 'insurance': return t('earnings.tx_insurance', { defaultValue: 'Seguro de viaje' });
      case 'fx': return t('earnings.tx_fx', { defaultValue: 'Ajuste por tipo de cambio' });
      case 'adjustment':
      default: return t('earnings.tx_adjustment', { defaultValue: 'Ajuste' });
    }
  };

  const renderTransaction = ({ item }: { item: DriverMovement }) => {
    const view = movementView(item);
    const { signedAmount, isCredit } = view;
    const txColor = isCredit ? colors.success.DEFAULT : colors.error.DEFAULT;
    const txLabel = driverTxLabel(view);
    const receipt = view.kind === 'recharge' && item.payment_intent_id
      ? receiptByPiId.get(item.payment_intent_id)
      : null;
    const canDownload = !!receipt?.pdf_storage_path;
    const ride = view.kind === 'commission' && item.ride_id
      ? rides?.get(item.ride_id)
      : undefined;
    const date = formatWalletMovementDate(item.created_at);
    const details = ride ? walletRidePresentation(ride, date, t) : undefined;
    const title = details ? `${txLabel} · ${details.label}` : txLabel;
    const note = movementNote(item, txLabel);
    const amount = `${view.isZero ? '' : isCredit ? '+' : '−'}${formatCUP(Math.abs(signedAmount))}`;
    const Row = ride ? Pressable : View;
    const lastLine = (!details || details.cashLabel) && (
      <Text style={{ color: palette.ink.secondary, fontSize: 12, marginTop: note ? 0 : 2, ...(note && MOVEMENT_ROW_WHOLE_LINE) }}>
        {details?.cashLabel ?? date}
      </Text>
    );

    return (
      <View
        style={{
          marginHorizontal: 16,
          marginBottom: 8,
          backgroundColor: palette.bg.elev1,
          borderRadius: 14,
          ...CARD_SHADOW,
        }}
      >
        {/* The movement is one piece for a screen reader, and its receipt button is another. */}
        <Row
          onPress={ride ? () => router.push(`/trip/${ride.id}`) : undefined}
          accessibilityRole={ride ? 'button' : undefined}
          accessible
          accessibilityLabel={details || note ? [title, note, details?.cashLabel, amount].filter(Boolean).join('. ') : `${title}: ${amount}`}
          style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 14 }}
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
            <Ionicons name={walletTxnIcon(view) as keyof typeof Ionicons.glyphMap} size={18} color={txColor} />
          </View>
          <View style={MOVEMENT_ROW}>
            <View style={MOVEMENT_ROW_WORDS}>
              <Text style={{ color: palette.ink.primary, fontWeight: '600', fontSize: 14 }}>
                {title}
              </Text>
              {!note && lastLine}
            </View>
            <Text color="error" style={[{ ...MOVEMENT_ROW_AMOUNT, fontWeight: '700', fontSize: 15, ...TABULAR }, isCredit && { color: colors.success.DEFAULT }]}>
              {amount}
            </Text>
            {note && (
              <Text numberOfLines={movementNoteLines(fontScale)} style={{ ...MOVEMENT_ROW_WHOLE_LINE, color: palette.ink.secondary, fontSize: 13 }}>
                {note}
              </Text>
            )}
            {note && lastLine}
          </View>
        </Row>
        {canDownload && receipt && (
          <Pressable
            onPress={() => openReceiptNative(receipt.pdf_storage_path!, receipt.receipt_no)}
            disabled={openingReceipt === receipt.receipt_no}
            // A plain style: iOS dropped this layout from a style function, and the pill touched the
            // edge of the card and was 29 points tall. The 44 points overlap the row's own margin.
            style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, marginTop: -12, marginBottom: 2 }}
            accessibilityRole="button"
            accessibilityLabel={t('wallet.download_receipt_aria', {
              defaultValue: 'Descargar comprobante {{no}}',
              no: receipt.receipt_no,
            })}
          >
            {({ pressed }) => (
              <View
                style={{
                  alignSelf: 'flex-start',
                  opacity: pressed ? 0.65 : 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: palette.accent.warm,
                  borderRadius: 9999,
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  marginLeft: 52, // aligns with text start (icon 40 + margin 12)
                }}
              >
                <Ionicons
                  name={openingReceipt === receipt.receipt_no ? 'hourglass-outline' : 'document-text-outline'}
                  size={11}
                  color={colors.brand.black}
                  style={{ marginRight: 4 }}
                />
                <Text style={{ color: colors.brand.black, fontSize: 11, fontWeight: '700' }}>
                  {openingReceipt === receipt.receipt_no
                    ? t('wallet.opening_receipt', { defaultValue: 'Abriendo…' })
                    : `${t('wallet.download_receipt', { defaultValue: 'Comprobante' })} ${receipt.receipt_no}`}
                </Text>
              </View>
            )}
          </Pressable>
        )}
      </View>
    );
  };

  // ── Stagger entrance animations ────────────────────────────────────
  // 4 sections: balance hero (0), recharge CTA (1), stats row (2), txns header (3).
  // Each fades in + slides up 12px. Kicks off when `loading` flips false.
  const fadeAnim = useRef([
    new Animated.Value(0),
    new Animated.Value(0),
    new Animated.Value(0),
    new Animated.Value(0),
  ]).current;
  useEffect(() => {
    if (!loading) {
      Motion.stagger(
        80,
        fadeAnim.map((a) =>
          Motion.timing(a, {
            toValue: 1,
            duration: 380,
            useNativeDriver: true,
            easing: Easing.out(Easing.cubic),
          }),
        ),
      ).start();
    }
  }, [loading, fadeAnim]);

  const sectionTranslateY = (idx: number) =>
    fadeAnim[idx]!.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });

  const sectionStyle = (idx: number) => ({
    opacity: fadeAnim[idx]!,
    transform: [{ translateY: sectionTranslateY(idx) }],
  });

  if (loading) {
    return (
      <Screen
        bg="cuban"
        statusBarStyle={isDark ? 'light-content' : 'dark-content'}
      >
        <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: 16, paddingTop: 16 }}>
          <Text style={{ color: palette.ink.primary, fontSize: 28, fontWeight: '800', marginBottom: 20 }}>
            {t('wallet.balance_title', { defaultValue: 'TriciCoin' })}
          </Text>
          {/* Hero skeleton */}
          <View style={{ height: 160, borderRadius: 24, backgroundColor: palette.bg.elev1, marginBottom: 20, ...CARD_SHADOW }} />
          {/* CTA skeleton */}
          <View style={{ height: 60, borderRadius: 20, backgroundColor: palette.bg.elev1, marginBottom: 20, opacity: 0.6 }} />
          {/* Stats skeleton */}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1, height: 100, borderRadius: 16, backgroundColor: palette.bg.elev1 }} />
            <View style={{ flex: 1, height: 100, borderRadius: 16, backgroundColor: palette.bg.elev1 }} />
          </View>
        </View>
      </Screen>
    );
  }

  const balance = summary?.available_balance ?? 0;
  const tripsCovered = balance > 0 ? coveredTrips(balance, averageCommission) : null;
  const held = summary?.held_balance ?? 0;
  const totalEarned = summary?.total_earned ?? 0;
  const totalSpent = summary?.total_spent ?? 0;
  // TG-97 (approved 2026-12-06): the dollars of the whole balance at the day's rate and, apart,
  // the part with a protected value. The anchor alone next to the balance read as if 5,371 CUP
  // were worth $1.48, when only 1,446 of them were anchored.
  const usd = isUsableUsdCupRate(exchangeRate)
    ? walletUsdBreakdown({ balanceCup: balance, usdCupRate: exchangeRate, anchorUsdCents, unbackedCup }) : null;
  const balanceUsdLine = usd && `≈ ${formatUSDWithCode(usd.equivalentUsd)}${
    usd.allProtected
      ? ` · ${t('wallet.usd_protected_all', { defaultValue: 'con valor protegido' })}`
      : usd.protectedUsd != null
        ? ` · ${t('wallet.usd_protected_part', { amount: formatUSDWithCode(usd.protectedUsd), defaultValue: '{{amount}} con valor protegido' })}`
        : ''
  }`;

  return (
    <Screen
      bg="cuban"
      statusBarStyle={isDark ? 'light-content' : 'dark-content'}
    >
      <View style={{ flex: 1, backgroundColor: palette.bg.paper }}>
        <FlatList
          data={transactions}
          keyExtractor={(item) => item.id}
          renderItem={renderTransaction}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.3}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={colors.brand.orange}
            />
          }
          contentContainerStyle={{ paddingBottom: 32 }}
          ListHeaderComponent={
            <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
              {/* Header — title + export CSV */}
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
                <Text style={{ color: palette.ink.primary, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 }}>
                  {t('wallet.balance_title', { defaultValue: 'TriciCoin' })}
                </Text>
                <Pressable
                  onPress={handleExportCSV}
                  disabled={!canExport}
                  style={({ pressed }) => [
                    {
                      width: 40,
                      height: 40,
                      borderRadius: 12,
                      backgroundColor: palette.bg.elev2,
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: !canExport ? 0.4 : 1,
                    },
                    pressed && { transform: [{ scale: 0.94 }] },
                  ]}
                  accessibilityRole="button"
                  accessibilityHint={t('wallet.export_limit')}
                  accessibilityLabel={t('wallet.export_csv', { defaultValue: 'Exportar CSV' })}
                >
                  <Ionicons name="download-outline" size={18} color={palette.ink.secondary} />
                </Pressable>
              </View>

              {/* ── Hero Balance Card ──────────────────────────────── */}
              <Animated.View style={[sectionStyle(0), { borderRadius: 24, overflow: 'hidden', marginBottom: 18, ...HERO_SHADOW }]}>
                {/* Layer 1: base gradient */}
                <LinearGradient
                  colors={isDark ? ['#11172A', '#18203A'] : ['#FFFFFF', '#FFFBF5']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFillObject}
                />
                {/* Layer 2: orange glow accent (top-right corner) */}
                <LinearGradient
                  colors={[palette.accent.orangeGlow, 'transparent']}
                  start={{ x: 1, y: 0 }}
                  end={{ x: 0.5, y: 0.5 }}
                  style={{ position: 'absolute', top: 0, right: 0, width: 180, height: 180 }}
                  pointerEvents="none"
                />
                {/* Layer 3: content */}
                <View style={{ padding: 24 }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '700',
                      letterSpacing: 1.6,
                      color: palette.ink.secondary,
                      textTransform: 'uppercase',
                      marginBottom: 10,
                    }}
                  >
                    {t('wallet.balance_label', { defaultValue: 'Saldo TriciCoin' })}
                  </Text>
                  <Text
                    style={{
                      fontFamily: 'Inter_800ExtraBold',
                      fontSize: 42,
                      letterSpacing: -1.2,
                      lineHeight: 48,
                      color: palette.ink.primary,
                      ...TABULAR,
                    }}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {formatCUP(balance)}
                  </Text>
                  {balanceUsdLine && <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: palette.accent.warm,
                        marginRight: 8,
                      }}
                    />
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: '600',
                        color: palette.accent.warm,
                        ...TABULAR,
                      }}
                    >
                      {balanceUsdLine}
                    </Text>
                  </View>}
                  {/* elTOQUE's terms ask to be named: once in the page, under the dollars (TG-489). */}
                  {balanceUsdLine && rateFromElToque && (
                    <Text style={{ fontSize: 12, color: palette.ink.secondary, marginTop: 4, marginLeft: 14 }}>
                      {t('common:wallet.rate_source', { defaultValue: 'Tasa informal de elTOQUE' })}
                    </Text>
                  )}
                  {tripsCovered != null && (
                    <Text style={{ color: palette.ink.secondary, marginTop: 8 }}>
                      {tripsCovered === 0
                        ? t('wallet.coverage_top_up')
                        : t('wallet.coverage_trips', { count: tripsCovered })}
                    </Text>
                  )}
                  {held > 0 && (
                    <View
                      style={{
                        marginTop: 16,
                        alignSelf: 'flex-start',
                        flexDirection: 'row',
                        alignItems: 'center',
                        backgroundColor: palette.accent.orangeGlow,
                        borderRadius: 9999,
                        paddingHorizontal: 12,
                        paddingVertical: 5,
                      }}
                    >
                      <Ionicons name="lock-closed" size={11} color={palette.accent.orange} style={{ marginRight: 5 }} />
                      <Text style={{ color: palette.accent.orange, fontSize: 12, fontWeight: '700', ...TABULAR }}>
                        {t('wallet.held', { defaultValue: 'Retenido' })}: {formatCUP(held)}
                      </Text>
                    </View>
                  )}
                </View>
              </Animated.View>

              {/* ── Quick actions: Recargar + Regalar as ONE continuous 50/50
                  segmented bar (warm orange half + cool dusk half, flush, no
                  gap, rounded outer corners). Entrance fade/translate stays on
                  the outer Animated.View; the inner View clips the two gradients
                  (overflow:'hidden' can't share a View with a shadow). Half
                  widths are px via a PLAIN object style — function-style arrays
                  drop width/flex in this RN (see CLAUDE.md). Gift is closed-loop:
                  a driver gifts TriciCoin to another active TriciGo user. */}
              <Animated.View
                style={{
                  opacity: fadeAnim[1]!,
                  marginBottom: 24,
                  transform: [{ translateY: sectionTranslateY(1) }],
                }}
              >
                <View style={{ borderRadius: 20, ...QUICK_ACTIONS_SHADOW }}>
                  <View style={{ flexDirection: 'row', borderRadius: 20, overflow: 'hidden' }}>
                    <Pressable
                      onPress={() => router.push('/wallet/recharge')}
                      accessibilityRole="button"
                      accessibilityLabel={t('wallet.recharge_a11y', { defaultValue: 'Recargar saldo' })}
                      style={{ width: quickActionHalf }}
                      android_ripple={{ color: 'rgba(255,255,255,0.18)' }}
                    >
                      {({ pressed }) => (
                        <LinearGradient
                          colors={[colors.brand.orange, palette.accent.warm]}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 1 }}
                          style={{
                            width: '100%',
                            alignItems: 'center',
                            justifyContent: 'center',
                            paddingVertical: 18,
                            paddingHorizontal: 12,
                            minHeight: 96,
                            opacity: pressed ? 0.9 : 1,
                          }}
                        >
                          <Ionicons name="add-circle" size={28} color="#FFFFFF" />
                          <Text
                            style={{
                              color: '#FFFFFF',
                              fontFamily: 'Inter_700Bold',
                              fontSize: 15,
                              marginTop: 8,
                              letterSpacing: 0.3,
                              textAlign: 'center',
                            }}
                          >
                            {t('wallet.recharge', { defaultValue: 'Recargar' })}
                          </Text>
                        </LinearGradient>
                      )}
                    </Pressable>

                    <Pressable
                      onPress={() => router.push('/wallet/gift')}
                      accessibilityRole="button"
                      accessibilityLabel={t('wallet.gift', { defaultValue: 'Regalar' })}
                      style={{ width: quickActionHalf }}
                      android_ripple={{ color: 'rgba(255,255,255,0.18)' }}
                    >
                      {({ pressed }) => (
                        <LinearGradient
                          colors={[palette.accent.duskDeep, palette.accent.dusk]}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 1 }}
                          style={{
                            width: '100%',
                            alignItems: 'center',
                            justifyContent: 'center',
                            paddingVertical: 18,
                            paddingHorizontal: 12,
                            minHeight: 96,
                            opacity: pressed ? 0.9 : 1,
                          }}
                        >
                          <Ionicons name="gift" size={28} color="#FFFFFF" />
                          <Text style={{ color: '#FFFFFF', fontFamily: 'Inter_700Bold', fontSize: 15, marginTop: 8, letterSpacing: 0.3 }}>
                            {t('wallet.gift', { defaultValue: 'Regalar' })}
                          </Text>
                        </LinearGradient>
                      )}
                    </Pressable>
                  </View>
                </View>
              </Animated.View>

              {assistant ? <AssistantCard title={t('assistant.entry_wallet')} character={assistant.character} style={{ marginBottom: 20 }} /> : null}

              {/* ── Stats row ──────────────────────────────────────── */}
              <Animated.View style={[sectionStyle(2), { flexDirection: 'row', gap: 12, marginBottom: 24 }]}>
                {[
                  { label: t('wallet.total_earned', { defaultValue: 'Entró' }), value: totalEarned, icon: 'trending-up' as const, tint: '#22C55E' },
                  { label: t('wallet.total_spent', { defaultValue: 'Salió' }), value: totalSpent, icon: 'trending-down' as const, tint: '#EF4444' },
                ].map((stat) => (
                  <View
                    key={stat.label}
                    style={{
                      flex: 1,
                      backgroundColor: palette.bg.elev1,
                      borderRadius: 16,
                      padding: 16,
                      ...CARD_SHADOW,
                    }}
                  >
                    <View
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 12,
                        backgroundColor: `${stat.tint}22`,
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: 12,
                      }}
                    >
                      <Ionicons name={stat.icon} size={18} color={stat.tint} />
                    </View>
                    <Text
                      style={{
                        color: palette.ink.primary,
                        fontFamily: 'Inter_700Bold',
                        fontSize: 17,
                        letterSpacing: -0.3,
                        ...TABULAR,
                      }}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                    >
                      {formatCUP(stat.value)}
                    </Text>
                    <Text style={{ color: palette.ink.secondary, fontSize: 12, marginTop: 4 }}>
                      {stat.label}
                    </Text>
                  </View>
                ))}
              </Animated.View>

              <Text style={{ color: palette.ink.primary, marginBottom: 8 }}>{t('wallet.export_limit')}</Text>
              {/* ── Transactions section header ─────────────────────── */}
              <Animated.View style={[sectionStyle(3), { flexDirection: 'row', alignItems: 'center', marginBottom: 12, paddingLeft: 4 }]}>
                <Text style={{ color: palette.ink.primary, fontSize: 16, fontWeight: '700', letterSpacing: -0.2 }}>
                  {t('wallet.transactions', { defaultValue: 'Transacciones' })}
                </Text>
                <View style={{ flex: 1, height: 1, backgroundColor: palette.line, marginLeft: 12 }} />
              </Animated.View>
            </View>
          }
          ListEmptyComponent={historyError ? null :
            <View style={{ paddingHorizontal: 16 }}>
              <EmptyState
                icon="wallet-outline"
                title={t('wallet.no_transactions_title', { defaultValue: 'Sin transacciones' })}
                description={t('wallet.no_transactions', { defaultValue: 'Aún no tienes transacciones. Completa viajes para empezar a ganar.' })}
              />
            </View>
          }
          ListFooterComponent={
            historyError ? (
              <Pressable accessibilityRole="button" onPress={handleRefresh} style={{ padding: 16 }}>
                <Text style={{ color: palette.ink.primary }}>{t('wallet.history_retry')}</Text>
              </Pressable>
            ) : transactions.length > 0 && hasMore ? (
              <View style={{ paddingVertical: 16, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={colors.brand.orange} />
              </View>
            ) : null
          }
        />
      </View>
    </Screen>
  );
}
