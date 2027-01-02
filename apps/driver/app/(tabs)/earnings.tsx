/**
 * Earnings dashboard — orchestrator.
 *
 * Cuban Modern wrapper + hero card + stagger entrance (PR post-#232).
 * Subcomponents internos (charts, heatmaps, quests, performance, activity)
 * SIGUEN usando midnightEmber tokens — se ven consistentes dentro de su
 * propia card sobre el paper Cuban. NO se refactoriza el midnightEmber
 * en este PR (decisión user: "Wrapper + Hero + Stagger" scope).
 *
 *   Subcomponents (intactos, midnightEmber):
 *     - EarningsHeader (sin uso ahora — reemplazado por hero card Cuban)
 *     - PeriodTabs                — Hoy / Semana / Mes pill row
 *     - EarningsGoalCard          — daily goal + milestone toasts
 *     - EarningsStatsCards        — rating and trip metrics
 *     - PerformanceMetricsSection — driver KPIs (acceptance, etc.)
 *     - QuestsSection             — quest progress list
 *     - RecentActivitySection     — collapsible txn list
 *
 *   Charts/Heatmaps (intactos, midnightEmber):
 *     - EarningsBarChart, HourlyHeatmap, PersonalPeakHours, EarningsByZoneChart
 *
 *   Hook (intacto):
 *     - useEarningsData — fetch (critical / deferred / trend / tx pagination)
 */
import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  View,
  ScrollView,
  RefreshControl,
  Animated,
  Easing,
  useColorScheme,
  useWindowDimensions,
} from 'react-native';
import { Motion } from '@tricigo/ui/motion';
import { router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { useTranslation } from '@tricigo/i18n';
import { cubanLight, cubanDark, colors, midnightEmber, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { formatCUP } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { EarningsBarChart } from '@/components/EarningsBarChart';
import { HourlyHeatmap } from '@/components/HourlyHeatmap';
import { PersonalPeakHours } from '@/components/earnings/PersonalPeakHours';
import { useDriverPeakHours } from '@/hooks/useDriverPeakHours';
import { EarningsByZoneChart } from '@/components/EarningsByZoneChart';
import { useDriverEarningsByZone } from '@/hooks/useDriverEarningsByZone';
import { useEarningsData, getDateRange, type Period } from '@/hooks/useEarningsData';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { SubsidyUnreadNotice } from '@/components/earnings/SubsidyUnreadNotice';
import { periodEarningsStats } from '@/utils/periodEarningsStats';
import { earningsChartSeries } from '@/utils/earningsChart';
import { PeriodTabs } from '@/components/earnings/PeriodTabs';
import { EarningsGoalCard } from '@/components/earnings/EarningsGoalCard';
import { EarningsStatsCards } from '@/components/earnings/EarningsStatsCards';
import { PerformanceMetricsSection } from '@/components/earnings/PerformanceMetricsSection';
import { QuestsSection } from '@/components/earnings/QuestsSection';
import { RecentActivitySection } from '@/components/earnings/RecentActivitySection';

// Tabular-nums style for number alignment
const TABULAR: { fontVariant: ('tabular-nums')[] } = { fontVariant: ['tabular-nums'] };

function NativeEarningsScreen({ userId }: { userId?: string }) {
  const { t } = useTranslation('driver');
  const driverProfileId = useDriverStore((s) => s.profile?.id);

  // Cuban Modern palette — warm cream / navy profundo
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const largeText = useWindowDimensions().fontScale >= 1.5;

  const HERO_SHADOW = {
    shadowColor: '#FF4D00',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: isDark ? 0.28 : 0.16,
    shadowRadius: 24,
    elevation: 12,
  };

  const [period, setPeriod] = useState<Period>('day');
  const [txExpanded, setTxExpanded] = useState(false);

  // N2 — personal peak hours
  const { data: peakHours, loading: peakHoursLoading } = useDriverPeakHours({
    driverId: driverProfileId,
    days: 30,
    enabled: !!driverProfileId,
  });

  const {
    loading,
    refreshing,
    periodTrips,
    tripsUnread,
    commissionRate,
    avgRating,
    totalReviews,
    prevPeriodEarnings,
    quests,
    driverStats,
    transactions,
    txAccountId,
    txHasMore,
    txLoading,
    loadMoreTransactions,
    refetch,
  } = useEarningsData({
    userId,
    driverProfileId,
    period,
    txExpanded,
  });

  // Tabs don't unmount in Expo: refresh earnings when the tab regains focus
  // (and when the app returns from background), so a just-completed trip shows
  // up without a manual pull-to-refresh. `refetch` is stable (useCallback).
  useRefreshOnFocus(refetch);

  // Per-period stats derived from the trips list. Net includes tips, like the
  // chart, the goal card and the previous period the trend compares against.
  const periodStats = useMemo(
    () => periodEarningsStats(periodTrips, commissionRate),
    [periodTrips, commissionRate],
  );

  const periodRange = useMemo(() => getDateRange(period), [period]);
  const { data: earningsByZone, loading: earningsByZoneLoading } = useDriverEarningsByZone({
    driverId: driverProfileId ?? null,
    start: periodRange.start,
    end: periodRange.end,
    enabled: !!driverProfileId,
  });

  // TG-97 (9): the week shows its seven days, Monday to Sunday, not only the
  // days with trips; the month keeps its days with trips, in date order.
  const chartData = useMemo(
    () =>
      earningsChartSeries(periodTrips, period, commissionRate, [
        t('earnings.weekday_mon'),
        t('earnings.weekday_tue'),
        t('earnings.weekday_wed'),
        t('earnings.weekday_thu'),
        t('earnings.weekday_fri'),
        t('earnings.weekday_sat'),
        t('earnings.weekday_sun'),
      ]),
    [periodTrips, period, commissionRate, t],
  );

  const trendPct = useMemo(() => {
    if (prevPeriodEarnings == null || prevPeriodEarnings === 0 || periodStats.netEarnings === null) return null;
    // #2 (audit 2026-06-04): comparar NET vs NET. El hero muestra netEarnings y
    // prevPeriodEarnings ya es net (suma de tripNetEarnings); antes usaba
    // totalEarnings (BRUTO) → la tendencia no coincidía con el número mostrado.
    return Math.round(((periodStats.netEarnings - prevPeriodEarnings) / prevPeriodEarnings) * 100);
  }, [periodStats.netEarnings, prevPeriodEarnings]);
  // No change is neither good nor bad, as on the home.
  const trend = trendPct === null || trendPct === 0
    ? { symbol: '→', ink: palette.ink.secondary, fill: palette.bg.elev2 }
    : trendPct > 0
      ? { symbol: '↑', ink: isDark ? colors.success.light : colors.success.dark, fill: '#22C55E22' }
      : { symbol: '↓', ink: isDark ? colors.error.onDark : colors.error.dark, fill: '#EF444422' };

  const hasNoEarningsData =
    !loading && !tripsUnread && periodStats.totalEarnings === 0 && periodStats.completedCount === 0;

  // ── Stagger entrance — 5 sections ──────────────────────────────────
  const fadeAnim = useRef([
    new Animated.Value(0),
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

  // ── Hero copy by period ────────────────────────────────────────────
  const breakdown = [
    { label: t('earnings.breakdown_fares'), amount: formatCUP(periodStats.totalEarnings) },
    {
      label: t('earnings.tx_commission'),
      amount: periodStats.totalCommission ? `−${formatCUP(periodStats.totalCommission)}` : formatCUP(0),
    },
  ];
  if (periodStats.totalTips > 0) {
    breakdown.push({ label: t('earnings.breakdown_tips'), amount: `+${formatCUP(periodStats.totalTips)}` });
  }
  if (periodStats.totalSubsidy !== 0) {
    breakdown.push({
      label: t('trip.promo_subsidy'),
      amount: periodStats.totalSubsidy === null ? t('earnings.amount_unread') : `+${formatCUP(periodStats.totalSubsidy)}`,
    });
  }

  const tripsCountLabel =
    periodStats.completedCount === 1
      ? t('earnings.hero_one_trip', { defaultValue: '1 viaje' })
      : t('earnings.hero_n_trips', {
          defaultValue: '{{count}} viajes',
          count: periodStats.completedCount,
        });

  return (
    <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper }}>
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: SCREEN_GUTTER, paddingTop: SCREEN_HEADER_TOP, paddingBottom: 32 }}
          // TG-326: a first tap on "Guardar meta" reaches the button with the keyboard open.
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refetch}
              tintColor={colors.brand.orange}
              accessibilityLabel={t('earnings.refresh', { defaultValue: 'Actualizar ganancias' })}
            />
          }
        >
          {/* ── Hero Earnings Card ─────────────────────────────────── */}
          <Animated.View style={[sectionStyle(0), { backgroundColor: palette.bg.elev1, borderRadius: 24, overflow: 'hidden', marginBottom: 18, ...HERO_SHADOW }]}>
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
                {t('earnings.breakdown_net')}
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
                {loading || tripsUnread || periodStats.netEarnings === null ? '—' : formatCUP(periodStats.netEarnings)}
              </Text>
              {!loading && !tripsUnread && (
                <View style={{ marginTop: 12, gap: 4 }}>
                  {breakdown.map(({ label, amount }) => (
                    // The label wraps: at 360 dp a long one pushed its amount off the card. The amount
                    // never breaks: with large text, when not even that is enough, the whole amount goes
                    // below (TG-109). A one-word label has no second line to take, so it keeps its width.
                    // On Android the row did not wrap and broke "Comisi-ón" at 320 dp and 200 %: with large text
                    // the amount is always under its name (TG-513).
                    <View key={label} style={largeText ? null : { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 }}>
                      <Text style={{ ...(!largeText && { flexGrow: 1, flexShrink: 1, flexBasis: label.includes(' ') ? '45%' : 'auto' }), color: palette.ink.secondary }}>{label}</Text>
                      <Text style={{ flexShrink: 0, marginLeft: 'auto', textAlign: 'right', color: palette.ink.primary, ...TABULAR }}>{amount}</Text>
                    </View>
                  ))}
                </View>
              )}
              {!loading && periodStats.netEarnings === null && (
                <SubsidyUnreadNotice color={palette.ink.secondary} retrying={refreshing} onRetry={refetch} />
              )}
              {!loading && !tripsUnread && (
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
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
                      fontSize: 14,
                      fontWeight: '600',
                      color: palette.accent.warmText,
                      ...TABULAR,
                    }}
                  >
                    {tripsCountLabel}
                  </Text>
                </View>
              )}
              {/* Trend indicator — pill if trendPct available */}
              {!loading && trendPct != null && (
                <View
                  style={{
                    marginTop: 14,
                    alignSelf: 'flex-start',
                    maxWidth: '100%',
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: trend.fill,
                    borderRadius: 9999,
                    paddingHorizontal: 12,
                    paddingVertical: 5,
                  }}
                >
                  <Text style={{ color: trend.ink, fontSize: 12, fontWeight: '700', marginRight: 4 }}>
                    {trend.symbol}
                  </Text>
                  <Text style={{ color: trend.ink, fontSize: 12, fontWeight: '700', flexShrink: 1, ...TABULAR }}>
                    {Math.abs(trendPct)}% {t('earnings.vs_prev_period', { defaultValue: 'vs período anterior' })}
                  </Text>
                </View>
              )}
            </View>
          </Animated.View>

          {loading ? (
            // Light skeleton — let the hero "—" hold space while sections load
            <View style={{ marginTop: 8 }}>
              <View style={{ height: 120, borderRadius: 18, backgroundColor: palette.bg.elev1, marginBottom: 14 }} />
              <View style={{ height: 60, borderRadius: 16, backgroundColor: palette.bg.elev1, marginBottom: 14 }} />
              <View style={{ height: 180, borderRadius: 18, backgroundColor: palette.bg.elev1 }} />
            </View>
          ) : (
            <>
              {/* ── Period Tabs ──────────────────────────────────── */}
              <Animated.View style={sectionStyle(1)}>
                <PeriodTabs period={period} onChange={setPeriod} />
              </Animated.View>

              {/* ── Daily Goal ───────────────────────────────────────
                  A goal for the day, so only under "Hoy" (TG-97, 11). It sits
                  below the tabs, so the tabs stay put when it is not there. */}
              {period === 'day' && !tripsUnread && (
                <Animated.View style={sectionStyle(2)}>
                  <EarningsGoalCard currentEarnings={periodStats.netEarnings} />
                </Animated.View>
              )}

              {/* ── Charts + Stats ───────────────────────────────── */}
              <Animated.View style={sectionStyle(3)}>
                {tripsUnread ? (
                  <ErrorState title={t('earnings.load_error')} retryLabel={t('common.retry')} retrying={refreshing} onRetry={refetch} />
                ) : hasNoEarningsData ? (
                  <EmptyState
                    icon="wallet-outline"
                    title={
                      period === 'day'
                        ? t('earnings.no_earnings_today_title', { defaultValue: 'Aún sin ganancias hoy' })
                        : period === 'week'
                          ? t('earnings.no_earnings_week_title', { defaultValue: 'Aún sin ganancias esta semana' })
                          : t('earnings.no_earnings_month_title', { defaultValue: 'Aún sin ganancias este mes' })
                    }
                    description={t('earnings.no_earnings_cta_description', {
                      defaultValue: 'Conéctate para empezar a recibir ofertas. Tus ganancias aparecen aquí al completar el primer viaje.',
                    })}
                    action={{
                      label: t('earnings.go_online_cta', { defaultValue: 'Ir a Inicio' }),
                      onPress: () => router.push('/(tabs)'),
                    }}
                  />
                ) : (
                  <>
                    {period !== 'day' && chartData.length > 0 && (
                      <EarningsBarChart data={chartData} theme={isDark ? 'dark' : 'light'} />
                    )}
                    <EarningsStatsCards
                      stats={periodStats}
                      avgRating={avgRating}
                      totalReviews={totalReviews}
                    />
                    {periodTrips.length > 0 && (
                      <HourlyHeatmap trips={periodTrips} theme={isDark ? 'dark' : 'light'} />
                    )}
                    <PersonalPeakHours data={peakHours} loading={peakHoursLoading} />
                    <EarningsByZoneChart data={earningsByZone} loading={earningsByZoneLoading} />
                  </>
                )}
              </Animated.View>

              {/* ── Quests + Performance + Activity ──────────────── */}
              {!hasNoEarningsData && !tripsUnread && (
                <Animated.View style={sectionStyle(4)}>
                  <QuestsSection quests={quests} />
                  <PerformanceMetricsSection stats={driverStats} />
                  <RecentActivitySection
                    transactions={transactions}
                    userId={userId}
                    accountId={txAccountId}
                    loading={txLoading}
                    hasMore={txHasMore}
                    onLoadMore={loadMoreTransactions}
                    onExpandedChange={setTxExpanded}
                  />
                </Animated.View>
              )}
            </>
          )}
        </ScrollView>
      </View>
    </Screen>
  );
}

export default function EarningsScreen() {
  const userId = useAuthStore((s) => s.user?.id);
  return <NativeEarningsScreen key={userId} userId={userId} />;
}

// Reference: midnightEmber kept imported for potential subcomponent override
// (not used directly here — subcomponents handle their own tokens).
void midnightEmber;
