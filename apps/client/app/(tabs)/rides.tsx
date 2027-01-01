import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { View, FlatList, Pressable, RefreshControl, Alert, Image, StyleSheet, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { useTabScreenEdges } from '@/hooks/useTabScreenEdges';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { rideService } from '@tricigo/api/services/ride';
import { useGuestRidesEnabled } from '@tricigo/api';
import { isUsableUsdCupRate, formatUSD, cupToUsd, formatTime, generateHistoryCSV, getRelativeDay, triggerSelection, logger, formatTimestamp, rideAmountFormatter, rideCharge, rideHistoryStatus, type RideHistoryStatus, appendNewById, readErrorKey } from '@tricigo/utils';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';
import { AnimatedCard, StaggeredList } from '@tricigo/ui/AnimatedCard';
import type { Ride, ServiceTypeSlug, PaymentMethod } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useShownAddress } from '@/lib/useShownAddress';
import { useTokens } from '@/hooks/useTokens';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { isDeliveryRide } from '@/lib/deliveryCopy';
import { useThemeStore } from '@/stores/theme.store';
import { StatusBadge } from '@tricigo/ui/StatusBadge';
import { RouteSummary } from '@tricigo/ui/RouteSummary';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { HistoryFilters } from '@tricigo/ui/HistoryFilters';
import type { HistoryFilterState } from '@tricigo/ui/HistoryFilters';
import { colors, darkColors, subtleText } from '@tricigo/theme';
import { Ionicons } from '@expo/vector-icons';
import * as Sharing from 'expo-sharing';
// Bugfix: the new expo-file-system SDK moved legacy helpers like
// `cacheDirectory` and `EncodingType` behind /legacy. The driver app
// already uses the legacy import for the same CSV-export pattern — sync
// the client so `FileSystem.cacheDirectory` resolves at runtime instead
// of hitting a TypeError when a rider exports their ride history.
import * as FileSystem from 'expo-file-system/legacy';
import Toast from 'react-native-toast-message';
import { vehicleSelectionImages } from '@/utils/vehicleImages';
import { useConfirmedUsdCupRateWithRefresh } from '@/hooks/useConfirmedUsdCupRate';

import { Platform, useColorScheme } from 'react-native';

const EXPORT_TOUCH = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

const PAGE_SIZE = 20;

// The status pill of a history row. A disputed ride was completed and is under
// review: amber, not the red of a cancelled ride. Its text on the dark card
// is a lighter amber (#B45309 there is 2.9:1; #FBBF24 is 8.6:1).
const HISTORY_STATUS_COLORS: Record<RideHistoryStatus, { tint: string; text: string; textDark: string }> = {
  completed: { tint: '#22C55E', text: '#166534', textDark: '#4ADE80' },
  canceled: { tint: '#EF4444', text: '#B91C1C', textDark: '#FCA5A5' },
  disputed: { tint: '#F59E0B', text: '#B45309', textDark: '#FBBF24' },
};

// Tabular-nums for monetary alignment (mirrors driver trips.tsx).
const TABULAR: { fontVariant: ('tabular-nums')[] } = { fontVariant: ['tabular-nums'] };

// Web rides: uses real data from Supabase
type WebFilterTab = 'all' | 'completed' | 'canceled';

const WEB_PAGE_SIZE = 20;

/* ── CSS keyframes for web rides animations ── */
const WEB_RIDES_CSS = `
  @keyframes wr-fadeInUp {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: translateY(0); }
  }
`;

// Keys carry their namespace: this file has a common and a rider hook.
const WEB_SERVICE_LABELS: Record<string, { labelKey: string; defaultLabel: string }> = {
  triciclo_basico: { labelKey: 'rider:service_type.triciclo_basico', defaultLabel: 'Triciclo' },
  triciclo_premium: { labelKey: 'rider:service_type.triciclo_premium', defaultLabel: 'Triciclo Premium' },
  triciclo_cargo: { labelKey: 'rider:service_type.triciclo_cargo', defaultLabel: 'Triciclo Cargo' },
  moto_standard: { labelKey: 'rider:service_type.moto_standard', defaultLabel: 'Moto' },
  moto_deportiva: { labelKey: 'rider:service_type.moto_deportiva', defaultLabel: 'Moto Deportiva' },
  auto_standard: { labelKey: 'rider:service_type.auto_standard', defaultLabel: 'Auto' },
  auto_confort: { labelKey: 'rider:service_type.auto_confort', defaultLabel: 'Confort' },
  mensajeria: { labelKey: 'rider:delivery_trip.list_label', defaultLabel: 'Envío' },
    bicicleta_envio: { labelKey: 'rider:service_type.bicicleta_envio', defaultLabel: 'Bicicleta' },
};

const WEB_PAYMENT_LABELS: Record<string, { labelKey: string; defaultLabel: string }> = {
  cash: { labelKey: 'rider:payment.cash', defaultLabel: 'Efectivo' },
  tricicoin: { labelKey: 'rider:payment.tricicoin', defaultLabel: 'TriciCoin' },
  mixed: { labelKey: 'rider:payment.mixed', defaultLabel: 'Mixto' },
  corporate: { labelKey: 'rider:payment.corporate', defaultLabel: 'Corporativo' },
};

function webGroupRidesByDate(
  rides: Ride[],
  todayLabel: string,
  yesterdayLabel: string,
): { label: string; rides: Ride[] }[] {
  const groups: Map<string, Ride[]> = new Map();
  for (const ride of rides) {
    const label = getRelativeDay(ride.created_at, todayLabel, yesterdayLabel);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(ride);
  }
  return Array.from(groups.entries()).map(([label, groupRides]) => ({ label, rides: groupRides }));
}

/** Services the history filter offers, in the order the booking screen shows them. */
const HISTORY_SERVICE_TYPES = ['triciclo_basico', 'moto_standard', 'moto_deportiva', 'auto_standard', 'auto_confort', 'mensajeria', 'bicicleta_envio'] as const;

function WebRidesScreen() {
  const guestRidesEnabled = useGuestRidesEnabled();
  const { shownAddress } = useShownAddress();
  const { t } = useTranslation('common');
  const userId = useAuthStore((s) => s.user?.id);
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const [rides, setRides] = useState<Ride[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [activeTab, setActiveTab] = useState<WebFilterTab>('all');
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  const font = { fontFamily: 'Montserrat, system-ui, sans-serif' };

  // Theme-aware palette — mirrors the app's cubanDark tokens. Brand orange,
  // semantic status greens/reds and skeleton greys stay fixed.
  const c = isDark
    ? {
        bg: '#0A0E1A',
        surface: '#11172A',
        elevated: '#18203A',
        text: '#F4F0EA',
        textMuted: '#B7C4CF',
        textSubtle: subtleText.dark,
        border: 'rgba(244,240,234,0.10)',
      }
    : {
        bg: '#fafafa',
        surface: '#fff',
        elevated: '#f5f5f5',
        text: '#1a1a1a',
        textMuted: colors.text.secondary,
        textSubtle: subtleText.light,
        border: '#f0f0f0',
      };

  const fetchRides = useCallback(async (p: number, tab: WebFilterTab, append: boolean) => {
    if (!userId) return;
    if (append) setLoadingMore(true); else setLoading(true);
    try {
      const data = await rideService.getRideHistoryFiltered({
        userId,
        page: p,
        pageSize: WEB_PAGE_SIZE,
        ...(tab !== 'all' && { status: [tab] }),
      });
      if (append) {
        setRides((prev) => [...prev, ...data]);
      } else {
        setRides(data);
      }
      setHasMore(data.length >= WEB_PAGE_SIZE);
    } catch (err) {
      logger.error('Rides fetch error', { error: String(err) });
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    setPage(0);
    fetchRides(0, activeTab, false);
  }, [userId, activeTab, fetchRides]);

  // Stale-on-mount fix: this is a tab (stays mounted), so reload the active tab
  // when the screen regains focus / the app returns to foreground — a just-
  // completed or cancelled ride should appear without a full restart.
  const refetchOnFocus = useCallback(() => {
    if (!userId) return;
    setPage(0);
    fetchRides(0, activeTab, false);
  }, [userId, activeTab, fetchRides]);
  useRefreshOnFocus(refetchOnFocus);

  const handleLoadMore = useCallback(() => {
    const nextPage = page + 1;
    setPage(nextPage);
    fetchRides(nextPage, activeTab, true);
  }, [page, activeTab, fetchRides]);

  const filterTabs: { key: WebFilterTab; label: string }[] = useMemo(() => [
    { key: 'all', label: t('rider:rides_history.all_statuses', { defaultValue: 'Todos' }) },
    { key: 'completed', label: t('rider:rides_history.completed', { defaultValue: 'Completado' }) },
    { key: 'canceled', label: t('rider:rides_history.canceled', { defaultValue: 'Cancelado' }) },
  ], [t]);

  const webLabel = (labels: Record<string, { labelKey: string; defaultLabel: string }>, value: string) => {
    const entry = labels[value];
    return entry ? t(entry.labelKey, { defaultValue: entry.defaultLabel }) : value;
  };
  const dateGroups = webGroupRidesByDate(
    rides,
    t('today', { defaultValue: 'Hoy' }),
    t('yesterday', { defaultValue: 'Ayer' }),
  );
  let globalCardIdx = 0;

  return (
    <div style={{ height: 'calc(100vh - 60px)', overflowY: 'auto', background: c.bg, ...font }}>
      <style dangerouslySetInnerHTML={{ __html: WEB_RIDES_CSS }} />

      <div style={{ maxWidth: 560, margin: '0 auto', padding: '24px 20px' }}>
        <h1 style={{ fontSize: 'clamp(1.5rem, 4vw, 2rem)', fontWeight: 800, marginBottom: 20, color: c.text }}>
          {t('rider:rides_history.title', { defaultValue: 'Mis viajes' })}
        </h1>

        {/* Filter tabs — identical to web */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 20, overflowX: 'auto' }}>
          {filterTabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => { if (tab.key !== activeTab) { setActiveTab(tab.key); setRides([]); setPage(0); } }}
              style={{
                display: 'inline-flex', alignItems: 'center',
                padding: '8px 18px', borderRadius: 999,
                fontSize: 13, fontWeight: 600, cursor: 'pointer',
                whiteSpace: 'nowrap', ...font,
                transition: 'all 0.2s ease',
                ...(activeTab === tab.key
                  ? { background: '#FF4D00', borderColor: '#FF4D00', color: '#fff', border: '1.5px solid #FF4D00' }
                  : { background: 'transparent', border: `1.5px solid ${c.border}`, color: c.textMuted }),
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Loading */}
        {loading && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {[0, 1, 2, 3].map((i) => {
              const skelStrong = isDark ? '#18203A' : '#f0f0f0';
              const skelSoft = isDark ? '#141B30' : '#f5f5f5';
              return (
                <div key={i} style={{ padding: '16px 20px', borderRadius: 12, border: `1px solid ${c.border}`, background: c.surface }}>
                  <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                    <div style={{ width: 40, height: 40, borderRadius: 8, background: skelStrong }} />
                    <div style={{ flex: 1 }}>
                      <div style={{ width: '40%', height: 14, background: skelStrong, borderRadius: 4, marginBottom: 6 }} />
                      <div style={{ width: '25%', height: 10, background: skelSoft, borderRadius: 4 }} />
                    </div>
                  </div>
                  <div style={{ width: '80%', height: 12, background: skelSoft, borderRadius: 4, marginBottom: 8 }} />
                  <div style={{ width: '60%', height: 12, background: skelSoft, borderRadius: 4 }} />
                </div>
              );
            })}
          </div>
        )}

        {/* Empty — UX: split by cause so the CTA matches the situation.
             First-time users (filter = 'all') get a warm push-to-home;
             users who filtered themselves into an empty result get a
             one-click way to restore 'all'. Bare "Sin viajes todavía"
             was a dead end on day 1 and "No hay viajes con este filtro"
             didn't offer the obvious next step. */}
        {!loading && rides.length === 0 && (
          <div style={{ textAlign: 'center', padding: '60px 20px', color: c.textMuted }}>
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke={isDark ? '#3A4661' : '#ccc'} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ margin: '0 auto 16px' }}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9L18 10l-2.7-3.6A2 2 0 0013.7 5H10l-2.7 1.4L5 10 2.5 11.1C1.7 11.3 1 12.1 1 13v3c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/></svg>
            <div style={{ fontSize: 18, fontWeight: 700, color: c.text, marginBottom: 8 }}>
              {activeTab === 'all'
                ? t('rider:rides_history.empty_all_title', { defaultValue: 'Sin viajes todavía' })
                : activeTab === 'completed'
                  ? t('rider:rides_history.empty_completed_title', { defaultValue: 'Sin viajes completados' })
                  : t('rider:rides_history.empty_canceled_title', { defaultValue: 'Sin viajes cancelados' })}
            </div>
            <div style={{ fontSize: 14, color: c.textMuted, marginBottom: 20 }}>
              {activeTab === 'all'
                ? t('rider:rides_history.empty_all_body', {
                    defaultValue: 'Cuando completes un viaje, aparecerá aquí con todos los detalles.',
                  })
                : t('rider:rides_history.empty_filter_body', { defaultValue: 'No hay viajes con este filtro.' })}
            </div>
            {activeTab === 'all' ? (
              <button
                type="button"
                onClick={() => router.push('/(tabs)')}
                style={{
                  padding: '10px 20px', borderRadius: 10, border: 'none',
                  background: colors.brand.orange, color: '#fff', fontSize: 14,
                  fontWeight: 600, cursor: 'pointer',
                }}
              >
                {t('rider:rides_history.request_cta', { defaultValue: 'Pide tu primer viaje' })}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { setActiveTab('all'); setRides([]); setPage(0); }}
                style={{
                  padding: '10px 20px', borderRadius: 10,
                  background: c.surface, color: colors.brand.orange, fontSize: 14,
                  fontWeight: 600, cursor: 'pointer',
                  border: '1px solid ' + colors.brand.orange,
                }}
              >
                {t('wallet.show_all', { defaultValue: 'Mostrar todos' })}
              </button>
            )}
          </div>
        )}

        {/* Rides grouped by date — identical to web */}
        {!loading && rides.length > 0 && (
          <div>
            {dateGroups.map((group) => (
              <div key={group.label}>
                {/* Date header */}
                <div style={{
                  fontSize: 11, fontWeight: 700, textTransform: 'uppercase' as const,
                  letterSpacing: '0.06em', color: c.textSubtle,
                  padding: '12px 0 8px', marginTop: 8,
                }}>
                  {group.label}
                </div>

                {/* Cards */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {group.rides.map((ride) => {
                    const cardIdx = globalCardIdx++;
                    // TG-123: the status decides what was charged (with the tip).
                    const rCharge = rideCharge(ride);
                    // TG-102: the CUP number in the ride's unit, as on every other screen of the
                    // ride: TriciCoin when it was paid with TriciCoin (1 TriciCoin = 1 CUP).
                    const rFmt = rideAmountFormatter(ride);
                    const fareLabel = rCharge.kind === 'not_charged'
                      ? t('common:ride_charge.not_charged')
                      : rFmt(rCharge.cup);
                    const serviceType = ride.service_type ?? '';
                    const guestLabel = guestRidesEnabled && ride.requester_rides_along === false ? t('rider:guest_ride.guest_ride') : null;
                    const isCompleted = ride.status === 'completed';

                    return (
                      <div
                        key={ride.id}
                        onClick={() => router.push(`/ride/${ride.id}`)}
                        style={{
                          padding: '16px 20px', borderRadius: 12,
                          border: `1px solid ${c.border}`, background: c.surface,
                          cursor: 'pointer',
                          transition: 'box-shadow 0.2s ease, transform 0.2s ease',
                          opacity: 0,
                          animation: `wr-fadeInUp 0.4s ease ${Math.min(cardIdx * 0.05, 0.4)}s forwards`,
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.boxShadow = isDark ? '0 4px 12px rgba(0,0,0,0.4)' : '0 4px 12px rgba(0,0,0,0.08)'; e.currentTarget.style.transform = 'translateY(-2px)'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.transform = 'translateY(0)'; }}
                      >
                        {/* Header */}
                        {guestLabel && <div style={{ color: c.textMuted, marginBottom: 8 }}>{guestLabel}</div>}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                            <div style={{
                              width: 40, height: 40, borderRadius: 8,
                              background: c.elevated, display: 'flex',
                              alignItems: 'center', justifyContent: 'center',
                            }}>
                              <Image
                                source={vehicleSelectionImages[serviceType as ServiceTypeSlug] ?? vehicleSelectionImages.auto_standard}
                                style={{ width: 28, height: 28 }}
                                resizeMode="contain"
                              />
                            </div>
                            <div>
                              <div style={{ fontSize: 14, fontWeight: 600, color: c.text, lineHeight: '1.3' }}>
                                {webLabel(WEB_SERVICE_LABELS, serviceType)}
                              </div>
                              <div style={{ fontSize: 12, color: c.textSubtle, marginTop: 1 }}>
                                {formatTime(ride.created_at)}
                              </div>
                            </div>
                          </div>
                          {/* Status badge */}
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', gap: 5,
                            padding: '4px 10px', borderRadius: 999,
                            fontSize: 11, fontWeight: 700,
                            textTransform: 'uppercase' as const, letterSpacing: '0.03em',
                            background: isCompleted ? 'rgba(34,197,94,0.08)' : 'rgba(239,68,68,0.08)',
                            color: isCompleted ? '#22c55e' : '#ef4444',
                          }}>
                            <span style={{
                              width: 6, height: 6, borderRadius: '50%',
                              background: 'currentColor', flexShrink: 0,
                            }} />
                            {isCompleted
                              ? t('rider:rides_history.completed', { defaultValue: 'Completado' })
                              : t('rider:rides_history.canceled', { defaultValue: 'Cancelado' })}
                          </span>
                        </div>

                        {/* Route */}
                        <div style={{ display: 'flex', gap: 12, marginBottom: 12, paddingLeft: 4 }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 12, paddingTop: 4 }}>
                            <div style={{
                              width: 10, height: 10, borderRadius: '50%',
                              background: '#22c55e', flexShrink: 0,
                              boxShadow: '0 0 0 3px rgba(34,197,94,0.15)',
                            }} />
                            <div style={{
                              width: 2, flex: 1, minHeight: 24, borderRadius: 1,
                              backgroundImage: `repeating-linear-gradient(to bottom, ${c.border} 0px, ${c.border} 3px, transparent 3px, transparent 6px)`,
                            }} />
                            <div style={{
                              width: 10, height: 10, borderRadius: '50%',
                              background: '#ef4444', flexShrink: 0,
                              boxShadow: '0 0 0 3px rgba(239,68,68,0.15)',
                            }} />
                          </div>
                          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12, minWidth: 0 }}>
                            <div>
                              <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase' as const, letterSpacing: '0.04em', color: c.textSubtle, marginBottom: 1 }}>{t('rider:rides_history.date_from', { defaultValue: 'Desde' })}</div>
                              <div style={{ fontSize: 13, fontWeight: 500, color: c.text, lineHeight: '1.3', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shownAddress(ride.pickup_address)}</div>
                            </div>
                            <div>
                              <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase' as const, letterSpacing: '0.04em', color: c.textSubtle, marginBottom: 1 }}>{t('rider:rides_history.date_to', { defaultValue: 'Hasta' })}</div>
                              <div style={{ fontSize: 13, fontWeight: 500, color: c.text, lineHeight: '1.3', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shownAddress(ride.dropoff_address)}</div>
                            </div>
                          </div>
                        </div>

                        {/* Footer */}
                        <div style={{
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                          paddingTop: 12, borderTop: `1px solid ${c.border}`,
                        }}>
                          <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: 18, fontWeight: 800, color: c.text, letterSpacing: '-0.02em' }}>
                              {fareLabel}
                            </span>
                            {(ride.tip_amount ?? 0) > 0 && (
                              <span style={{ fontSize: 11, fontWeight: 600, color: '#16a34a', marginTop: 2 }}>
                                {t('rider:ride.tip_included', { defaultValue: 'Propina incluida' })} +{rFmt(ride.tip_amount ?? 0)}
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: c.textSubtle, fontWeight: 500 }}>
                            {ride.estimated_distance_m != null && ride.estimated_distance_m > 0 && (
                              <span>{(ride.estimated_distance_m / 1000).toFixed(1)} km ·</span>
                            )}
                            <span>{webLabel(WEB_PAYMENT_LABELS, ride.payment_method)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Load more */}
            {hasMore && (
              <button
                onClick={handleLoadMore}
                disabled={loadingMore}
                style={{
                  width: '100%', marginTop: 16, padding: '12px 24px',
                  borderRadius: 12, border: '1.5px solid #FF4D00',
                  background: 'transparent', color: '#FF4D00',
                  fontWeight: 600, fontSize: 14, cursor: 'pointer',
                  ...font, transition: 'all 0.2s ease',
                  opacity: loadingMore ? 0.5 : 1,
                }}
              >
                {loadingMore ? t('loading', { defaultValue: 'Cargando...' }) : t('rider:rides_history.load_more', { defaultValue: 'Cargar más' })}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function NativeRidesScreen() {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const guestRidesEnabled = useGuestRidesEnabled();
  const screenEdges = useTabScreenEdges('rides');
  const { t } = useTranslation('rider');
  const { shownAddress } = useShownAddress();
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const tokens = useTokens();
  const userId = useAuthStore((s) => s.user?.id);
  // TG-102: one rate per screen. Every row's dollar figure uses this one read of
  // today's rate, not each ride's stored rate; with no rate read, no dollars.
  // R1-03: "Reintentar" and pull to refresh read it again with the rides.
  const [usdCupRate, refreshUsdCupRate] = useConfirmedUsdCupRateWithRefresh();

  // Dynamic card shadow (mirrors driver trips.tsx): stronger in dark, soft in light.
  // One object per theme, so renderItem below is not rebuilt on every render.
  const CARD_SHADOW = useMemo(() => ({
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.4 : 0.06,
    shadowRadius: 8,
    elevation: 2,
  }), [isDark]);

  const [rides, setRides] = useState<Ride[]>([]);
  const [scheduledRides, setScheduledRides] = useState<Ride[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // TG-390: why the next page did not come. The rides already here stay.
  const [moreError, setMoreError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(0);
  // Whether the last read came back full, so another page may follow. Counted
  // on the rows the query returned: the list on screen can be shorter, since
  // a page that overlaps the one before it is deduped (below).
  const [hasMore, setHasMore] = useState(false);
  const [filters, setFilters] = useState<HistoryFilterState>({});
  // The page on screen, with the query it belongs to. `page` is the one asked for, and it only
  // moves on once that one is here. A reload on focus that fails meanwhile does not change that:
  // with the next page still pending, another "load more" skipped it whole.
  const [shown, setShown] = useState<{ userId?: string; filters: HistoryFilterState; page: number } | null>(null);
  const pageShown = shown?.userId === userId && shown?.filters === filters && shown?.page === page;

  // Invalidate reads on query changes/unmount, not on another refresh. Within
  // the same query, only a newer successful response supersedes an older one.
  const queryGenerationRef = useRef(0);
  const historySeqRef = useRef(0);
  const scheduledSeqRef = useRef(0);
  const appliedSeqRef = useRef({ history: 0, scheduled: 0 });
  useEffect(() => {
    queryGenerationRef.current++;
    return () => { queryGenerationRef.current++; };
  }, [userId, page, filters]);

  // Scheduled rides depend only on the rider, not the history's filters/pages.
  const scheduledGenerationRef = useRef(0);
  useEffect(() => {
    scheduledGenerationRef.current++;
    return () => { scheduledGenerationRef.current++; };
  }, [userId]);

  // Tabs stay mounted: a real return must refresh even during the first load.
  // Suppress only the focus delivered by the hook's mounting effect.
  const [reloadTick, setReloadTick] = useState(0);
  const quietReloadRef = useRef(false);
  const mountingRef = useRef(true);
  const refreshOnFocus = useCallback(() => {
    if (!userId || mountingRef.current) return;
    quietReloadRef.current = true;
    setReloadTick((n) => n + 1);
  }, [userId]);
  useRefreshOnFocus(refreshOnFocus);
  useEffect(() => {
    mountingRef.current = false;
    return () => { mountingRef.current = true; };
  }, []);

  // Both initial/page-zero reads and quiet reloads share the same ordering.
  // A scheduled-read failure leaves the last successful result on screen.
  const fetchScheduledRides = useCallback(async () => {
    if (!userId) return;
    const generation = scheduledGenerationRef.current;
    const seq = ++scheduledSeqRef.current;
    try {
      const rows = await rideService.getScheduledRides(userId);
      if (generation !== scheduledGenerationRef.current || seq <= appliedSeqRef.current.scheduled) return;
      appliedSeqRef.current.scheduled = seq;
      setScheduledRides(rows);
    } catch {
      // Scheduled rides are optional; their failure must not break history.
    }
  }, [userId]);

  // The services a rider can pick today (R8-03): triciclo_premium is no
  // longer offered and auto_confort was missing.
  const serviceTypes = HISTORY_SERVICE_TYPES.map((value) => ({ value, label: t(`service_type.${value}`) }));

  const paymentMethods = [
    { value: 'cash', label: t('payment.cash', { defaultValue: 'Efectivo' }) },
    { value: 'tricicoin', label: t('payment.tricicoin', { defaultValue: 'TriciCoin' }) },
    // A TriciCoin ride the wallet did not cover is stored as mixed (00637).
    { value: 'mixed', label: t('payment.mixed', { defaultValue: 'Mixto' }) },
  ];

  const filterLabels = useMemo(() => ({
    filters: t('rides_history.filters', { defaultValue: 'Filtros' }),
    all: t('rides_history.all_statuses', { defaultValue: 'Todos' }),
    completed: t('rides_history.completed', { defaultValue: 'Completado' }),
    canceled: t('rides_history.canceled', { defaultValue: 'Cancelado' }),
    serviceType: t('rides_history.service_type', { defaultValue: 'Tipo de servicio' }),
    paymentMethod: t('rides_history.payment_method', { defaultValue: 'Método de pago' }),
    clearFilters: t('rides_history.clear_filters', { defaultValue: 'Limpiar filtros' }),
  }), [t]);

  useEffect(() => {
    if (!userId) return;
    const generation = queryGenerationRef.current;
    const seq = ++historySeqRef.current;
    const isCurrentQuery = () => generation === queryGenerationRef.current;
    // A reload on focus keeps the list on screen (no skeleton) and re-reads
    // every page already loaded in one query, so the list is not cut back to
    // the first page under the rider's finger.
    const quiet = quietReloadRef.current;
    quietReloadRef.current = false;
    if (!quiet) setLoading(true);
    if (quiet) void fetchScheduledRides();

    async function fetchRides() {
      let covered = false;
      try {
        const data = await rideService.getRideHistoryFiltered({
          userId: userId!,
          page: quiet ? 0 : page,
          pageSize: quiet ? (page + 1) * PAGE_SIZE : PAGE_SIZE,
          status: filters.status,
          serviceType: filters.serviceType as ServiceTypeSlug | undefined,
          paymentMethod: filters.paymentMethod as PaymentMethod | undefined,
          dateFrom: filters.dateFrom,
          dateTo: filters.dateTo,
        });
        if (isCurrentQuery() && seq > appliedSeqRef.current.history) {
          appliedSeqRef.current.history = seq;
          // Completed, canceled and disputed rides only: `getRideHistoryFiltered`
          // asks for no other status. A pending scheduled ride is 'searching' and
          // comes from `getScheduledRides` (below), as on the web
          // (apps/web/src/app/rides/page.tsx), where the database's clock says
          // which ones are still due (R9-04).
          if (quiet || page === 0) {
            setRides(data);
          } else {
            // Offset pages shift when a ride lands on top between two "load
            // more" taps (a ride that just ended): the next page then starts
            // with a ride already on screen. Keep the first copy.
            setRides((prev) => appendNewById(prev, data));
          }
          // Counted on the rows the query returned: the list on screen can be
          // shorter, since a page that overlaps the one before it is deduped.
          setHasMore(data.length >= (quiet ? (page + 1) * PAGE_SIZE : PAGE_SIZE));
          setShown({ userId, filters, page });
          covered = true;
          setError(null);
          setMoreError(null);
        }
      } catch (err) {
        logger.error('Error fetching rides', { error: String(err) });
        // A failed quiet reload leaves the list it had on screen.
        if (isCurrentQuery() && seq > appliedSeqRef.current.history && !quiet) {
          if (page === 0) setError(readErrorKey(err, 'rider/rides'));
          else setMoreError(readErrorKey(err, 'rider/rides_more'));
        }
      } finally {
        if (isCurrentQuery()) {
          // A quiet reload that failed leaves the page still being read as it was.
          if (!quiet || covered) setLoading(false);
          setRefreshing(false);
        }
      }
    }

    fetchRides();
  }, [userId, page, filters, reloadTick, fetchScheduledRides]);

  // Scheduled rides come from their own query — page 0 owns the list, mirroring
  // apps/web/src/app/rides/page.tsx. Failure leaves the section empty rather
  // than breaking the history below it.
  useEffect(() => {
    if (!userId || page !== 0) return;
    void fetchScheduledRides();
  }, [userId, page, fetchScheduledRides]);

  const handleFilterChange = useCallback((newFilters: HistoryFilterState) => {
    triggerSelection();
    setFilters(newFilters);
    setPage(0);
  }, []);

  const handleExportCSV = useCallback(async () => {
    if (rides.length === 0) return;
    const cacheDir = FileSystem.cacheDirectory;
    if (!cacheDir) {
      Toast.show({ type: 'error', text1: t('common:errors.export_unavailable', { defaultValue: 'Exportación no disponible' }) });
      return;
    }
    try {
      const csv = generateHistoryCSV(rides.map((r) => ({ ...r, pickup_address: shownAddress(r.pickup_address), dropoff_address: shownAddress(r.dropoff_address) })), 'es');
      const fileUri = cacheDir + 'historial_viajes.csv';
      await FileSystem.writeAsStringAsync(fileUri, csv, { encoding: FileSystem.EncodingType.UTF8 });
      await Sharing.shareAsync(fileUri, { mimeType: 'text/csv', dialogTitle: t('rides_history.export_dialog_title', { defaultValue: 'Exportar historial' }) });
    } catch (err) {
      logger.error('Error exporting CSV', { error: String(err) });
    }
  }, [rides, shownAddress, t]);

  const loadMore = useCallback(() => {
    // page + 1, not p + 1: two taps in the same frame ask for the same page.
    if (hasMore && pageShown) setPage(page + 1);
  }, [hasMore, pageShown, page]);

  // `page` is already the one that failed: the tick reads it again.
  const retryMore = useCallback(() => {
    setMoreError(null);
    setLoading(true);
    quietReloadRef.current = false;
    setReloadTick((n) => n + 1);
  }, []);

  // Pull-to-refresh is the same quiet reload as a focus, so successful
  // responses share their ordering, and it refreshes the scheduled rides
  // too: reading them from the history query (which never returns them)
  // emptied "VIAJES PROGRAMADOS" on every pull.
  const onRefresh = useCallback(() => {
    if (!userId) return;
    setRefreshing(true);
    quietReloadRef.current = true;
    setReloadTick((n) => n + 1);
    refreshUsdCupRate();
  }, [userId, refreshUsdCupRate]);

  const renderItem = useCallback(({ item, index }: { item: Ride; index: number }) => {
    // TG-123: the status decides what was charged (with the tip), as in the detail.
    const charge = rideCharge(item);
    const iCup = charge.cup;
    const isCanceled = item.status === 'canceled';
    const noCharge = charge.kind === 'not_charged';
    // TG-102: the CUP number in the ride's unit, as on every other screen of the ride. Never
    // final_fare_trc: rides completed before 00379 hold USD cents there (466 for 4,568 CUP).
    const iFmt = rideAmountFormatter(item);
    const fareLabel = iFmt(iCup);
    const fareUsd = isUsableUsdCupRate(usdCupRate) ? cupToUsd(iCup, usdCupRate) : null;
    const rowStatus = rideHistoryStatus(item.status);
    // QA R9-05: a delivery looked like any other ride in the list.
    const isDelivery = isDeliveryRide(item);
    const statusLabel =
      rowStatus === 'completed'
        ? (isDelivery ? t('delivery_trip.list_delivered') : t('rides_history.completed'))
        : rowStatus === 'disputed'
          ? t('rides_history.disputed', { defaultValue: 'En disputa' })
          : t(noCharge ? 'rides_history.canceled_without_charge' : 'rides_history.canceled');
    const dayLabel = `${getRelativeDay(item.created_at, t('common.today'), t('common.yesterday'))} · ${formatTime(item.created_at)}`;
    const dayAndKind = isDelivery ? `${dayLabel} · ${t('delivery_trip.list_label')}`
      : guestRidesEnabled && item.requester_rides_along === false ? `${dayLabel} · ${t('guest_ride.guest_ride')}` : dayLabel;
    // TG-112: a cancellation is not an alarm, so it is grey; completed and disputed keep their colours.
    const statusColor = rowStatus === 'canceled' ? tokens.ink.subtle : HISTORY_STATUS_COLORS[rowStatus].tint;
    const statusDarker = rowStatus === 'canceled'
      ? tokens.ink.secondary
      : HISTORY_STATUS_COLORS[rowStatus][isDark ? 'textDark' : 'text'];
    const pickupShown = shownAddress(item.pickup_address);
    const dropoffShown = shownAddress(item.dropoff_address);

    return (
      <AnimatedCard delay={Math.min(index * 60, 300)} style={{ marginBottom: 16 }}>
        <Pressable
          onPress={() => router.push(`/ride/${item.id}`)}
          accessibilityRole="button"
          accessibilityLabel={`${dayAndKind}, ${statusLabel}, ${pickupShown} → ${dropoffShown}, ${fareLabel}`}
          style={({ pressed }) => [
            {
              backgroundColor: tokens.bg.elev1,
              borderRadius: 16,
              ...CARD_SHADOW,
            },
            pressed && { opacity: 0.92, transform: [{ scale: 0.99 }] },
          ]}
        >
          {/* Date + status pill */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingHorizontal: 14,
              paddingTop: 14,
              paddingBottom: 10,
              ...(largeText ? { flexWrap: 'wrap', rowGap: 8 } : null),
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, ...(largeText ? { minWidth: 200, maxWidth: '100%' } : null) }}>
              {item.service_type && vehicleSelectionImages[item.service_type as ServiceTypeSlug] && (
                <Image
                  source={vehicleSelectionImages[item.service_type as ServiceTypeSlug]}
                  style={{ width: 28, height: 28, marginRight: 8, ...(largeText ? { flexShrink: 0 } : null) }}
                  resizeMode="contain"
                />
              )}
              <Text style={{ color: tokens.ink.secondary, fontSize: 12, fontWeight: '600', ...(largeText ? { flex: 1 } : null) }}>
                {dayAndKind}
              </Text>
            </View>
            <View
              style={{
                backgroundColor: rowStatus !== 'canceled' ? `${statusColor}22` : tokens.bg.elev2,
                borderRadius: 9999,
                paddingHorizontal: 10,
                paddingVertical: 3,
                ...(largeText ? { flexShrink: 0, maxWidth: '100%' } : null),
              }}
            >
              <Text
                style={{
                  color: statusDarker,
                  fontSize: 10,
                  fontWeight: '800',
                  textTransform: isCanceled ? 'none' : 'uppercase',
                  letterSpacing: 0.6,
                }}
              >
                {statusLabel}
              </Text>
            </View>
          </View>

          {/* Pickup -> dropoff */}
          <View style={{ flexDirection: 'row', paddingHorizontal: 14, paddingBottom: 12 }}>
            <View style={{ width: 12, alignItems: 'center', paddingTop: 5 }}>
              <View style={{ width: 9, height: 9, borderRadius: 4.5, backgroundColor: '#22C55E' }} />
              <View
                style={{ width: 2, flex: 1, backgroundColor: tokens.line, marginVertical: 3, minHeight: 16 }}
              />
              <View style={{ width: 9, height: 9, borderRadius: 2, backgroundColor: colors.brand.orange }} />
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={{ color: tokens.ink.primary, fontSize: 14, fontWeight: '500' }} numberOfLines={1}>
                {pickupShown}
              </Text>
              <View style={{ height: 14 }} />
              <Text style={{ color: tokens.ink.primary, fontSize: 14, fontWeight: '500' }} numberOfLines={1}>
                {dropoffShown}
              </Text>
            </View>
          </View>

          {/* Historical cancellation fees are real charges too. */}
          {!noCharge && <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              justifyContent: 'space-between',
              paddingHorizontal: 14,
              paddingTop: 12,
              paddingBottom: 14,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: tokens.line,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  color: tokens.ink.primary,
                  fontFamily: 'Montserrat_800ExtraBold',
                  fontSize: 20,
                  letterSpacing: -0.5,
                  ...TABULAR,
                }}
              >
                {fareLabel}
              </Text>
              {fareUsd !== null && <Text style={{ color: tokens.ink.subtle, fontSize: 11, marginTop: 3, ...TABULAR }}>
                {'\u2248'} {formatUSD(fareUsd)}
              </Text>}
              {!isCanceled && (item.tip_amount ?? 0) > 0 && (
                <Text style={{ color: '#16A34A', fontSize: 11, fontWeight: '600', marginTop: 2, ...TABULAR }}>
                  {t('ride.tip_included', { defaultValue: 'Propina incluida' })} +{iFmt(item.tip_amount ?? 0)}
                </Text>
              )}
            </View>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: tokens.bg.elev2,
                borderRadius: 9999,
                paddingHorizontal: 8,
                paddingVertical: 3,
              }}
            >
              <Ionicons
                name={item.payment_method === 'cash' ? 'cash-outline' : 'wallet-outline'}
                size={11}
                color={tokens.ink.secondary}
                style={{ marginRight: 4 }}
              />
              <Text style={{ color: tokens.ink.secondary, fontSize: 11, fontWeight: '600' }}>
                {item.payment_method === 'cash' ? t('payment.cash') : item.payment_method === 'corporate' ? t('payment.corporate') : t('payment.tricicoin')}
              </Text>
            </View>
          </View>}
        </Pressable>
      </AnimatedCard>
    );
  }, [t, tokens, isDark, CARD_SHADOW, shownAddress, guestRidesEnabled, usdCupRate, largeText]);

  return (
    <Screen bg="cuban" padded edges={screenEdges}>
      <View
        className="pt-4 flex-1"
        style={{ backgroundColor: tokens.bg.paper }}
      >
        <View className="flex-row items-center justify-between mb-4">
          <Text style={{ color: tokens.ink.primary, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 }}>
            {t('rides_history.title')}
          </Text>
          {rides.length > 0 && (
            <Pressable
              onPress={handleExportCSV}
              // TG-336: a style function lost its box on the phone (18 x 18.5 dp).
              // The Pressable is a plain 44 dp area; the 40 dp tile is inside.
              style={EXPORT_TOUCH}
              accessibilityRole="button"
              accessibilityLabel={t('rides_history.export_csv', { defaultValue: 'Exportar CSV' })}
            >
              {({ pressed }) => (
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    backgroundColor: tokens.bg.elev2,
                    alignItems: 'center',
                    justifyContent: 'center',
                    transform: [{ scale: pressed ? 0.94 : 1 }],
                  }}
                >
                  <Ionicons name="download-outline" size={18} color={tokens.ink.secondary} />
                </View>
              )}
            </Pressable>
          )}
        </View>

        <HistoryFilters
          filters={filters}
          onFilterChange={handleFilterChange}
          serviceTypes={serviceTypes}
          paymentMethods={paymentMethods}
          labels={filterLabels}
          dark={isDark}
        />

        {/* Scheduled rides section — Cuban Modern card with orange accent */}
        {scheduledRides.length > 0 && (
          <View className="mb-6">
            <Text
              variant="captionMono"
              style={{ color: tokens.ink.subtle, marginBottom: 8 }}
            >
              {t('ride.scheduled_rides_label', { defaultValue: 'VIAJES PROGRAMADOS' })}
            </Text>
            <StaggeredList staggerDelay={60}>
              {scheduledRides.map((ride) => (
                <Pressable key={ride.id} onPress={() => router.push(`/ride/${ride.id}`)}>
                  <View
                    style={{
                      backgroundColor: tokens.bg.elev1,
                      borderColor: tokens.accent.orange,
                      borderWidth: 1,
                      borderRadius: 16,
                      padding: 16,
                      marginBottom: 12,
                      // subtle orange glow on light, none in dark
                      ...(isDark ? {} : {
                        shadowColor: tokens.accent.orange,
                        shadowOpacity: 0.08,
                        shadowRadius: 12,
                        shadowOffset: { width: 0, height: 2 },
                        elevation: 1,
                      }),
                    }}
                  >
                    <View testID="scheduled-ride-when" className="flex-row items-center mb-2" style={largeText ? { flexWrap: 'wrap', rowGap: 8 } : undefined}>
                      <View
                        style={{
                          width: 32,
                          height: 32,
                          borderRadius: 999,
                          backgroundColor: tokens.accent.orangeGlow,
                          alignItems: 'center',
                          justifyContent: 'center',
                          marginRight: 12,
                        }}
                      >
                        <Ionicons name="calendar-outline" size={16} color={tokens.accent.orange} />
                      </View>
                      <View className="flex-1" style={largeText ? { flexGrow: 1, flexShrink: 1, flexBasis: 160, minWidth: 160 } : undefined}>
                        <Text
                          variant="bodySmall"
                          // TG-399: brand orange is 3.33:1 on white; light uses the link orange (TG-371).
                          style={{ color: isDark ? tokens.accent.orange : colors.link.onLight, fontWeight: '600' }}
                        >
                          {ride.scheduled_at
                            ? formatTimestamp(ride.scheduled_at, 'absolute')
                            : ''}
                        </Text>
                      </View>
                      <StatusBadge label={t('ride.scheduled_for', { defaultValue: 'Programado' })} variant="warning" />
                    </View>
                    <RouteSummary
                      pickupAddress={shownAddress(ride.pickup_address)}
                      dropoffAddress={shownAddress(ride.dropoff_address)}
                      compact
                    />
                  </View>
                </Pressable>
              ))}
            </StaggeredList>
          </View>
        )}

        {error && !loading ? (
          <ErrorState
            title={t('rides_history.error_title', { defaultValue: 'Error al cargar viajes' })}
            description={t(error)}
            onRetry={() => {
              setError(null);
              setPage(0);
              // With the page already 0 the line above changes nothing, and the
              // history effect would not run again: the rider got "Aún no has
              // hecho viajes". The tick re-runs it; the skeleton goes up in the
              // same render, so that empty state never shows in between.
              setLoading(true);
              quietReloadRef.current = false;
              setReloadTick((n) => n + 1);
              // The scheduled rides are read with page 0: a page change brings
              // them back, but at page 0 nothing would re-read them.
              if (page === 0) void fetchScheduledRides();
              refreshUsdCupRate();
            }}
            retryLabel={t('common:retry', { defaultValue: 'Reintentar' })}
          />
        ) : loading && page === 0 ? (
          <View className="py-4">
            <SkeletonListItem />
            <SkeletonListItem />
            <SkeletonListItem />
            <SkeletonListItem />
          </View>
        ) : (
          <FlatList
            data={rides}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                colors={[colors.brand.orange]}
                tintColor={colors.brand.orange}
              />
            }
            ListEmptyComponent={
              /* UX: mirror the web split. Truly-empty (no filters applied)
                 gets a warm push-to-home CTA; filtered-empty gets a one-tap
                 "limpiar filtros". Same pattern shipped in the driver
                 trips.tsx Round 8 empty state. */
              Object.values(filters).some((v) => v !== undefined && v !== null && v !== '') ? (
                <EmptyState
                  icon="filter-outline"
                  title={t('rides_history.no_results_title', { defaultValue: 'Sin resultados' })}
                  description={t('rides_history.no_results_description', { defaultValue: 'No hay viajes que coincidan con los filtros seleccionados.' })}
                  action={{
                    label: t('rides_history.clear_filters', { defaultValue: 'Limpiar filtros' }),
                    onPress: () => { setFilters({}); setPage(0); },
                  }}
                />
              ) : (
                <EmptyState
                  icon="car-outline"
                  title={t('rides_history.no_rides_title', { defaultValue: 'Aún no has hecho viajes' })}
                  description={t('rides_history.no_rides_description', { defaultValue: 'Cuando completes tu primer viaje aparecerá aquí con todos los detalles.' })}
                  action={{
                    label: t('rides_history.request_cta', { defaultValue: 'Pide tu primer viaje' }),
                    onPress: () => router.push('/(tabs)'),
                  }}
                />
              )
            }
            ListFooterComponent={
              moreError && !loading ? (
                <ErrorState
                  title={t('rides_history.error_title')}
                  description={t(moreError)}
                  onRetry={retryMore}
                />
              ) : hasMore ? (
                <Button
                  title={t('rides_history.load_more')}
                  variant="outline"
                  size="sm"
                  onPress={loadMore}
                  loading={loading && page > 0}
                  className="mb-6"
                />
              ) : null
            }
          />
        )}
      </View>
    </Screen>
  );
}

export default function RidesScreen() {
  if (Platform.OS === 'web') return <WebRidesScreen />;
  return <NativeRidesScreen />;
}
