/**
 * Driver performance dashboard — Phase 2 N3 deep slice.
 *
 * Aggregates the existing `driverService.getDriverStats()` snapshot
 * with the new `getPerformanceTrend(driverId, 30)` series (RPC from
 * migration 00260) into one screen:
 *
 *   - Headline cards (acceptance, cancellation, completion, rating,
 *     avg response time, total rides). Mirrors the data already
 *     surfaced on the earnings tab but consolidated.
 *   - Two 30-day sparklines (acceptance %, cancellation %). The acceptance
 *     one reads the offers (get_driver_acceptance_trend, 00853), not rides.
 *   - Soft alerts when:
 *       * cancellation_rate > 15% (policy threshold) — "Tu cancelación
 *         subió esta semana — ¿algo cambió?"
 *       * the acceptance of the last 7 days fell more than 15 points
 *
 * Tolerates missing trend data (00260, 00853 not applied to prod) — sparklines
 * just hide and the headline cards keep working from the snapshot.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, ScrollView, ActivityIndicator, StyleSheet } from 'react-native';
import { PlainText as RNText } from '@tricigo/ui/PlainText';
import { usePageScheme } from '@/hooks/usePageScheme';
import { router } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber, cubanLight, cubanDark, colors, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { driverService } from '@tricigo/api';
import { logger } from '@tricigo/utils';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverAcceptanceTrend } from '@/hooks/useDriverAcceptanceTrend';
import { useDriverPerformanceTrend } from '@/hooks/useDriverPerformanceTrend';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { acceptanceBars, weeklyAcceptanceDrop } from '@/utils/acceptanceTrend';

interface DriverStatsSnapshot {
  /** null: too few offers to tell (00853). */
  acceptanceRate: number | null;
  cancellationRate: number;
  completionRate: number;
  totalRidesOffered: number;
  totalRidesCompleted: number;
  ridesThisWeek: number;
  ridesThisMonth: number;
  avgResponseTimeS: number | null;
  ratingAvg: number;
}

/**
 * What the screen knows about one driver's summary. A failed read ('error') is not a confirmed
 * absence of data ('ready' with a null snapshot): TG-267. The entry belongs to `driverId`, so a
 * summary of another profile is never shown (TG-268).
 */
interface SnapshotRead {
  driverId: string;
  status: 'loading' | 'ready' | 'error';
  snapshot: DriverStatsSnapshot | null;
}

const SPARKLINE_HEIGHT = 48;
const SPARKLINE_BAR_GAP = 2;

/**
 * Tiny inline sparkline. Receives an array of values (0..1 normalized
 * already by the caller; null leaves the day empty) and renders
 * accent-colored bars. Avoids pulling in a chart library for a
 * 7-day-or-30-day series.
 */
function Sparkline({
  values,
  color,
}: {
  values: (number | null)[];
  color: string;
}) {
  if (values.length === 0) return null;
  return (
    <View style={[styles.sparklineRow, { height: SPARKLINE_HEIGHT }]}>
      {values.map((v, i) => {
        const clamped = Math.max(0, Math.min(1, v ?? 0));
        return (
          <View
            key={i}
            style={{
              flex: 1,
              marginRight: i === values.length - 1 ? 0 : SPARKLINE_BAR_GAP,
              height: Math.max(2, clamped * SPARKLINE_HEIGHT),
              backgroundColor: v == null ? 'transparent' : color,
              borderTopLeftRadius: 2,
              borderTopRightRadius: 2,
              alignSelf: 'flex-end',
            }}
          />
        );
      })}
    </View>
  );
}

interface MetricCardProps {
  label: string;
  value: string;
  hint?: string;
  warning?: boolean;
}

// The surface Card follows the phone (#F5F5F5 light, #262626 dark): its text has to as well. The light
// tokens (#0F172A, #5E6D82) fall to 1.3:1 and 2.9:1 on the dark card (TG-100).
const METRIC_TEXT = {
  light: { primary: midnightEmber.screen.text.primary, secondary: midnightEmber.screen.text.secondary, tertiary: midnightEmber.screen.text.tertiary, warning: colors.warning.dark, info: colors.info.dark },
  dark: { primary: cubanDark.ink.primary, secondary: cubanDark.ink.secondary, tertiary: colors.neutral[400], warning: midnightEmber.state.warning, info: colors.info.light },
} as const;

function MetricCard({ label, value, hint, warning }: MetricCardProps) {
  const text = METRIC_TEXT[usePageScheme() === 'dark' ? 'dark' : 'light'];
  return (
    <Card variant="surface" padding="md" style={{ flex: 1, minHeight: 92 }}>
      <RNText
        style={{
          fontSize: 11,
          fontWeight: '600',
          color: text.tertiary,
          letterSpacing: 0.5,
          textTransform: 'uppercase',
        }}
      >
        {label}
      </RNText>
      <RNText
        style={{
          fontSize: 24,
          fontWeight: '700',
          color: warning ? text.warning : text.primary,
          marginTop: 4,
        }}
      >
        {value}
      </RNText>
      {hint && (
        <RNText
          style={{
            fontSize: 11,
            color: text.tertiary,
            marginTop: 2,
          }}
        >
          {hint}
        </RNText>
      )}
    </Card>
  );
}

export default function PerformanceScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const ink = METRIC_TEXT[isDark ? 'dark' : 'light'];
  const driverProfile = useDriverStore((s) => s.profile);
  const driverId = driverProfile?.id ?? null;

  const [read, setRead] = useState<SnapshotRead | null>(null);
  // Every read takes a number; only the newest one may write the screen (TG-268). A profile change
  // and the unmount move the number on, so reads still in flight write nothing.
  const latestRead = useRef(0);

  const { trend, loading: loadingTrend } = useDriverPerformanceTrend({
    driverId,
    days: 30,
  });
  const { days: acceptanceDays, refetch: refetchAcceptance } = useDriverAcceptanceTrend(driverId);

  const refetchSnapshot = useCallback(() => {
    if (!driverId) return;
    const request = ++latestRead.current;
    const isLatest = () => request === latestRead.current;
    // A summary of this driver stays on screen while it refreshes; anything else shows the spinner.
    setRead((prev) => (prev?.driverId === driverId && prev.snapshot
      ? prev
      : { driverId, status: 'loading', snapshot: null }));
    driverService.getDriverStats(driverId).then(
      (data) => {
        if (!isLatest()) return;
        setRead({ driverId, status: 'ready', snapshot: data ?? null });
      },
      (err) => {
        logger.warn('[performance] snapshot failed', { error: String(err) });
        if (!isLatest()) return;
        // A failed refresh keeps the figures this driver already has; with none, say it failed.
        setRead((prev) => (prev?.driverId === driverId && prev.snapshot
          ? { ...prev, status: 'ready' }
          : { driverId, status: 'error', snapshot: null }));
      },
    );
  }, [driverId]);

  useEffect(() => {
    refetchSnapshot();
    return () => { latestRead.current += 1; };
  }, [refetchSnapshot]);

  // Stale-on-mount: refetch acceptance/cancellation/completion stats on focus /
  // foreground (a just-completed ride recomputes these).
  const refetchOnFocus = useCallback(() => {
    refetchSnapshot();
    refetchAcceptance();
  }, [refetchSnapshot, refetchAcceptance]);
  useRefreshOnFocus(refetchOnFocus);

  const acceptanceSeries = useMemo(() => acceptanceBars(acceptanceDays), [acceptanceDays]);
  const acceptanceDrop = useMemo(() => weeklyAcceptanceDrop(acceptanceDays), [acceptanceDays]);

  const cancellationSeries = useMemo(() => {
    return trend.map((d) => {
      const total = d.completed_count + d.canceled_count;
      if (total === 0) return 0;
      return d.canceled_count / total;
    });
  }, [trend]);

  if (!driverId) {
    return (
      <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} edges={SCREEN_EDGES_NO_BOTTOM} padded={false}>
        <View style={[styles.page, { backgroundColor: palette.bg.paper }]}>
        <ScreenHeader
          title={t('performance.title', { defaultValue: 'Mi desempeño' })}
          onBack={() => router.back()}
        />
        <View style={styles.centered}>
          <Text variant="body" color="secondary">
            {t('performance.no_profile', { defaultValue: 'Sin perfil de conductor' })}
          </Text>
        </View>
        </View>
      </Screen>
    );
  }

  const current = read?.driverId === driverId ? read : null;
  const snapshot = current?.snapshot ?? null;

  if (!current || current.status === 'loading') {
    return (
      <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} edges={SCREEN_EDGES_NO_BOTTOM} padded={false}>
        <View style={[styles.page, { backgroundColor: palette.bg.paper }]}>
        <ScreenHeader
          title={t('performance.title', { defaultValue: 'Mi desempeño' })}
          onBack={() => router.back()}
        />
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={midnightEmber.accent[500]} />
        </View>
        </View>
      </Screen>
    );
  }

  if (current.status === 'error') {
    return (
      <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} edges={SCREEN_EDGES_NO_BOTTOM} padded={false}>
        <View style={[styles.page, { backgroundColor: palette.bg.paper }]}>
        <ScreenHeader
          title={t('performance.title', { defaultValue: 'Mi desempeño' })}
          onBack={() => router.back()}
        />
        <View style={[styles.centered, styles.errorBox]}>
          <Text variant="body" color="secondary" style={{ textAlign: 'center', marginBottom: 16 }}>
            {t('performance.load_error', {
              defaultValue: 'No pudimos cargar tu desempeño. Revisa tu conexión e inténtalo de nuevo.',
            })}
          </Text>
          <Button
            title={t('performance.retry', { defaultValue: 'Reintentar' })}
            variant="outline"
            onPress={refetchSnapshot}
          />
        </View>
        </View>
      </Screen>
    );
  }

  if (!snapshot) {
    return (
      <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} edges={SCREEN_EDGES_NO_BOTTOM} padded={false}>
        <View style={[styles.page, { backgroundColor: palette.bg.paper }]}>
        <ScreenHeader
          title={t('performance.title', { defaultValue: 'Mi desempeño' })}
          onBack={() => router.back()}
        />
        <View style={styles.centered}>
          <Text variant="body" color="secondary">
            {t('performance.no_data', { defaultValue: 'Sin datos disponibles' })}
          </Text>
        </View>
        </View>
      </Screen>
    );
  }

  const cancellationOverPolicy = snapshot.cancellationRate > 0.15;

  return (
    <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} edges={SCREEN_EDGES_NO_BOTTOM} padded={false}>
      <View style={[styles.page, { backgroundColor: palette.bg.paper }]}>
      <ScreenHeader
        title={t('performance.title', { defaultValue: 'Mi desempeño' })}
        onBack={() => router.back()}
      />
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 40 + insets.bottom }]}>
        {/* Alerts (above the cards, at most one shown at a time, danger > warning) */}
        {cancellationOverPolicy && (
          <Card variant="outlined" padding="md" style={styles.alertCard}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
              <Ionicons name="warning-outline" size={18} color={midnightEmber.state.warning} style={{ marginTop: 2 }} />
              <View style={{ flex: 1 }}>
                <RNText style={[styles.alertTitle, { color: ink.warning }]}>
                  {t('performance.alert_cancellation_title', {
                    pct: Math.round(snapshot.cancellationRate * 100),
                  })}
                </RNText>
                <RNText style={[styles.alertBody, { color: ink.secondary }]}>
                  {t('performance.alert_cancellation_body', {
                    defaultValue: 'Cancelaciones repetidas bajan tu puntuación y tus ofertas. Si pasó algo puntual, ignora este aviso.',
                  })}
                </RNText>
              </View>
            </View>
          </Card>
        )}

        {acceptanceDrop != null && !cancellationOverPolicy && (
          <Card variant="outlined" padding="md" style={styles.alertCard}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
              <Ionicons name="trending-down-outline" size={18} color={midnightEmber.state.info} style={{ marginTop: 2 }} />
              <View style={{ flex: 1 }}>
                <RNText style={[styles.alertTitle, { color: ink.info }]}>
                  {t('performance.alert_acceptance_title', {
                    points: acceptanceDrop,
                  })}
                </RNText>
                <RNText style={[styles.alertBody, { color: ink.secondary }]}>
                  {t('performance.alert_acceptance_body', {
                    defaultValue: 'Es la comparación con la semana anterior. No cuentan los viajes que tomó otro conductor.',
                  })}
                </RNText>
              </View>
            </View>
          </Card>
        )}

        {/* Headline cards — 2 columns × 3 rows */}
        <View style={styles.cardGrid}>
          <View style={styles.cardRow}>
            <MetricCard
              label={t('performance.acceptance_label', { defaultValue: 'Aceptación' })}
              value={snapshot.acceptanceRate != null ? `${Math.round(snapshot.acceptanceRate * 100)}%` : '—'}
              hint={snapshot.acceptanceRate != null
                ? t('performance.acceptance_hint', { defaultValue: 'Sin los viajes que tomó otro conductor' })
                : t('performance.acceptance_hint_few', { defaultValue: 'Aún no hay datos suficientes' })}
            />
            <MetricCard
              label={t('performance.cancellation_label', { defaultValue: 'Cancelaciones' })}
              value={`${Math.round(snapshot.cancellationRate * 100)}%`}
              hint={t('performance.cancellation_hint', { defaultValue: 'Política: <15%' })}
              warning={cancellationOverPolicy}
            />
          </View>
          <View style={styles.cardRow}>
            <MetricCard
              label={t('performance.completion_label', { defaultValue: 'Completitud' })}
              value={`${Math.round(snapshot.completionRate * 100)}%`}
            />
            <MetricCard
              label={t('performance.rating_label', { defaultValue: 'Calificación' })}
              value={snapshot.ratingAvg ? snapshot.ratingAvg.toFixed(2) : '—'}
              hint={t('performance.rating_hint', { defaultValue: 'Promedio últimos viajes' })}
            />
          </View>
          <View style={styles.cardRow}>
            <MetricCard
              label={t('performance.response_label', { defaultValue: 'Respuesta media' })}
              value={
                snapshot.avgResponseTimeS != null
                  ? `${snapshot.avgResponseTimeS}s`
                  : '—'
              }
              hint={t('performance.response_hint', { defaultValue: 'Tiempo a aceptar' })}
            />
            <MetricCard
              label={t('performance.total_rides_label', { defaultValue: 'Viajes totales' })}
              value={`${snapshot.totalRidesCompleted}`}
              hint={t('performance.total_rides_hint', {
                offered: snapshot.totalRidesOffered,
              })}
            />
          </View>
        </View>

        {/* Sparklines — each one only with something to draw */}
        {acceptanceSeries.some((v) => v != null) && (
          <Card variant="surface" padding="md" style={{ marginTop: 16 }}>
            <RNText style={styles.trendLabel}>
              {t('performance.trend_acceptance', { defaultValue: 'Aceptación · 30 días' })}
            </RNText>
            <Sparkline values={acceptanceSeries} color={midnightEmber.accent[500]} />
          </Card>
        )}
        {trend.length > 0 && (
          <Card variant="surface" padding="md" style={{ marginTop: 12 }}>
            <RNText style={styles.trendLabel}>
              {t('performance.trend_cancellation', { defaultValue: 'Cancelación · 30 días' })}
            </RNText>
            <Sparkline values={cancellationSeries} color={midnightEmber.state.warning} />
          </Card>
        )}

        {trend.length === 0 && !loadingTrend && (
          <Card variant="outlined" padding="md" style={{ marginTop: 16 }}>
            <RNText style={[styles.alertBody, { textAlign: 'center', color: ink.secondary }]}>
              {t('performance.trend_unavailable', {
                defaultValue: 'Tendencia diaria no disponible aún. Vuelve en unos días.',
              })}
            </RNText>
          </Card>
        )}
      </ScrollView>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // TG-104: the cream page runs to the edges; the 20 pt gutter and the header's
  // top space are inside it, the same in every state of the screen.
  page: {
    flex: 1,
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SCREEN_HEADER_TOP,
  },
  body: {
    paddingTop: 16,
    paddingBottom: 40,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBox: {
    paddingHorizontal: 24,
  },
  alertCard: {
    marginBottom: 12,
    borderColor: midnightEmber.screen.line.default,
  },
  alertTitle: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  alertBody: {
    fontSize: 13,
    lineHeight: 18,
  },
  cardGrid: {
    gap: 12,
  },
  cardRow: {
    flexDirection: 'row',
    gap: 12,
  },
  trendLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: midnightEmber.screen.text.secondary,
    marginBottom: 8,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  sparklineRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
});
