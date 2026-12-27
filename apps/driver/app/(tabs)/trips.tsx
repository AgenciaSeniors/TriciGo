// ============================================================
// Mis Viajes — Cuban Modern redesign (post-PR #232).
//
// Trip cards refactoreados a paleta cubanLight/cubanDark con warm-gold
// accents, status pills colored-alpha, Inter_800ExtraBold tabular-nums
// para "Ganaste". Screen wrapper cream/navy. HistoryFilters (shared
// component) queda intacto (decisión user: out of scope).
//
// Lógica intacta: fetchTrips, paginación, filtros, CSV export, refresh,
// commission rate fallback.
// ============================================================

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  View,
  FlatList,
  Pressable,
  RefreshControl,
  Alert,
  Animated,
  Easing,
  StyleSheet,
} from 'react-native';
import { Motion } from '@tricigo/ui/motion';
import { router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { ScreenTitle } from '@tricigo/ui/ScreenTitle';
import { usePageScheme } from '@/hooks/usePageScheme';
import { useTabScreenEdges } from '@/hooks/useTabScreenEdges';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { driverService } from '@tricigo/api/services/driver';
import {
  isUsableUsdCupRate,
  formatTRC,
  formatUSDWithCode,
  driverRideAmount,
  generateHistoryCSV,
  getRelativeDay,
  formatTime,
  riderChargedTotal,
  rideCharge,
  useWalletExchangeRate,
  readErrorKey,
} from '@tricigo/utils';
import { walletService } from '@tricigo/api';
import { exchangeRateService } from '@tricigo/api/services/exchange-rate';
import { SubsidyUnreadNotice } from '@/components/earnings/SubsidyUnreadNotice';
import { tripNetEarnings } from '@/utils/tripNetEarnings';
import { paymentMethodLabel } from '@/utils/paymentMethodLabel';
import { tripHistoryStatus, isPaidTrip, tripHistoryQueryStatuses, type TripHistoryStatus } from '@/utils/tripHistoryStatus';
import type { Ride } from '@tricigo/types';
import { cubanLight, cubanDark, colors, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';
import { useDriverStore } from '@/stores/driver.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { API_MAX_ROWS } from '@/utils/apiMaxRows';
import { HistoryFilters } from '@tricigo/ui/HistoryFilters';
import type { HistoryFilterState } from '@tricigo/ui/HistoryFilters';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { Ionicons } from '@expo/vector-icons';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';

const EXPORT_TOUCH = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

const PAGE_SIZE = 20;
// The API answers with this many rows at most (max_rows).
const MAX_ROWS = API_MAX_ROWS;
const NO_TRIPS: Ride[] = [];

type PaidTrip = Ride & { commission_amount?: number | null; promo_subsidy_cup?: number | null };

/** What TriciGo paid for a discount does not change: an amount already read stays when a new read could not get it. */
function keepReadSubsidies(rows: PaidTrip[], before: PaidTrip[]): PaidTrip[] {
  const read = new Map(before.map((trip) => [trip.id, trip.promo_subsidy_cup]));
  return rows.map((trip) => (trip.promo_subsidy_cup === null && read.get(trip.id) != null
    ? { ...trip, promo_subsidy_cup: read.get(trip.id) } : trip));
}

// Tabular-nums style for number alignment
const TABULAR: { fontVariant: ('tabular-nums')[] } = { fontVariant: ['tabular-nums'] };

// The status pill of a trip card. Completed and canceled keep the colors they
// had; a disputed trip (completed, under review) gets amber.
const TRIP_STATUS_COLORS: Record<TripHistoryStatus, { tint: string; text: string; textDark: string }> = {
  completed: { tint: '#22C55E', text: '#166534', textDark: '#4ADE80' },
  canceled: { tint: '#EF4444', text: '#B91C1C', textDark: '#FCA5A5' },
  disputed: { tint: '#F59E0B', text: '#B45309', textDark: '#FBBF24' },
};

function NativeTripsScreen() {
  const screenEdges = useTabScreenEdges();
  const { t } = useTranslation('driver');
  const driverProfileId = useDriverStore((s) => s.profile?.id);

  // Cuban palette
  const isDark = usePageScheme() === 'dark'; // the title's scheme too (TG-358)
  const palette = isDark ? cubanDark : cubanLight;

  const CARD_SHADOW = {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.4 : 0.06,
    shadowRadius: 8,
    elevation: 2,
  };

  // TG-111: a card had no visible edge (white on cream, navy on navy; Android
  // draws only a faint elevation shadow), so the strongest line on the list was
  // the one between a trip's route and its earnings, and "Ganaste … · Efectivo"
  // read as the header of the next trip. The card's own edge is now the
  // strongest line in both modes, and the line inside the card is inset.
  const CARD_EDGE = `${palette.ink.subtle}8C`;

  // TG-312: the list is bound to the driver and filters its first page was
  // read for. Rows read for another selection are never shown or exported,
  // including the render after a filter change and before its read starts.
  const [accepted, setAccepted] = useState<{ key: string | null; rows: Ride[] }>({ key: null, rows: NO_TRIPS });
  // `loading` is the first page (skeleton); `loadingMore` is the next page.
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  // TG-209: whether to offer "Cargar más" depends on the size of the last page
  // the server returned, not on the number of cards: when a newer trip shifts
  // the offsets, a full page can repeat a trip and still leave more after it.
  const [hasMore, setHasMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filters, setFilters] = useState<HistoryFilterState>({ status: ['completed'] });
  const [commissionRate, setCommissionRate] = useState(0.15);
  const selectionKey = useMemo(() => JSON.stringify([driverProfileId ?? null, filters]), [driverProfileId, filters]);

  useEffect(() => {
    walletService.getConfigValue('commission_rate')
      .then((val) => {
        if (val) {
          const parsed = parseFloat(String(val).replace(/"/g, ''));
          if (!isNaN(parsed) && parsed > 0 && parsed < 1) setCommissionRate(parsed);
        }
      })
      .catch(() => { /* best-effort: queda en 0.15 */ });
  }, []);

  const serviceTypes = [
    { value: 'triciclo_basico', label: t('onboarding.triciclo', { defaultValue: 'Triciclo' }) },
    { value: 'moto_standard', label: t('onboarding.moto', { defaultValue: 'Moto' }) },
    { value: 'moto_deportiva', label: t('trip.moto_deportiva_badge', { defaultValue: 'Moto Deportiva' }) },
    { value: 'auto_standard', label: t('onboarding.auto', { defaultValue: 'Auto' }) },
    { value: 'auto_confort', label: t('onboarding.vehicle_confort', { defaultValue: 'Confort' }) },
    { value: 'bicicleta_envio', label: t('onboarding.bicicleta') },
  ];

  const paymentMethods = [
    { value: 'cash', label: t('common.cash', { defaultValue: 'Efectivo' }) },
    { value: 'tricicoin', label: t('trip.tricicoin', { defaultValue: 'TriciCoin' }) },
    // A TriciCoin ride the wallet did not cover is stored as mixed (00637).
    { value: 'mixed', label: t('rider:payment.mixed', { defaultValue: 'Mixto' }) },
  ];

  const tripStatusLabel = useCallback((status: TripHistoryStatus) => (
    status === 'completed'
      ? t('trips_history.completed', { defaultValue: 'Completado' })
      : status === 'disputed'
        ? t('trips_history.disputed', { defaultValue: 'En disputa' })
        : t('trips_history.canceled', { defaultValue: 'Cancelado' })
  ), [t]);

  const filterLabels = useMemo(() => ({
    filters: t('trips_history.filters', { defaultValue: 'Filtros' }),
    all: t('trips_history.all_statuses', { defaultValue: 'Todos' }),
    completed: t('trips_history.completed', { defaultValue: 'Completado' }),
    canceled: t('trips_history.canceled', { defaultValue: 'Cancelado' }),
    serviceType: t('trips_history.service_type', { defaultValue: 'Tipo de servicio' }),
    paymentMethod: t('trips_history.payment_method', { defaultValue: 'Método de pago' }),
    clearFilters: t('trips_history.clear_filters', { defaultValue: 'Limpiar filtros' }),
  }), [t]);

  // TG-208: the focus refresh, the filter read, pull to refresh, Retry and
  // "Cargar más" all go through readTrips. Each first-page read takes a new
  // generation; only a read of the current generation writes the list, the
  // error and the loading flags, so a slower, older read (a focus refresh that
  // returns after a filter change, a previous filter) can no longer replace
  // what the driver is looking at.
  const generationRef = useRef(0);
  // The page the next "Cargar más" asks for, and whether one is on its way.
  // A cursor belongs to the list the first-page read of its generation wrote:
  // while a first-page read is pending there is no valid cursor, so no page is
  // appended (a page started then would share the generation and write the
  // old cursor after the reload; TG-208 R1).
  const nextPageRef = useRef(1);
  const appendingRef = useRef(false);
  const firstPagePendingRef = useRef(false);
  const quietRef = useRef(false);
  // The driver came back and the pages on screen were not read again yet. The list goes by when a trip was
  // created: an older trip that ended meanwhile enters in the middle, where a next page never looks.
  const staleRef = useRef(false);
  const acceptedRef = useRef(accepted);
  acceptedRef.current = accepted;

  /**
   * `quiet` is the read of coming back to the tab: it asks again for every page on screen, in one request
   * (in parts of MAX_ROWS past that), and only the whole answer replaces them, together with the page that comes next. The trips stay on
   * screen while it is on its way, also when it fails. As `replace` it drew the loading rows again and lost
   * the place of a driver who had only opened one of the trips.
   * A "Cargar más" that arrives before that read ended asks for those pages and the next one together.
   */
  const readTrips = useCallback(async (mode: 'replace' | 'refresh' | 'quiet' | 'append') => {
    if (!driverProfileId) return;
    if (mode === 'append' && quietRef.current) {
      // Asked by hand, so it goes first: the quiet read is dropped.
      generationRef.current += 1;
      quietRef.current = false;
      firstPagePendingRef.current = false;
    }
    if (mode === 'append' && (appendingRef.current || firstPagePendingRef.current)) return;
    if (mode !== 'append') {
      generationRef.current += 1;
      firstPagePendingRef.current = true;
      quietRef.current = mode === 'quiet';
      if (mode === 'quiet') staleRef.current = true;
      appendingRef.current = false;
      setLoadingMore(false);
      if (mode !== 'quiet') {
        setError(null);
        setMoreError(null);
      }
      if (mode === 'refresh') setRefreshing(true);
      else if (mode === 'replace') setLoading(true);
    } else {
      appendingRef.current = true;
      setLoadingMore(true);
    }
    const generation = generationRef.current;
    const page = mode === 'append' ? nextPageRef.current : 0;
    const isCurrent = () => generationRef.current === generation;
    const key = selectionKey;

    const read = (fromPage: number, pageSize: number) => driverService.getTripHistoryFiltered({
      driverId: driverProfileId,
      page: fromPage,
      pageSize,
      status: tripHistoryQueryStatuses(filters.status),
      serviceType: filters.serviceType as any,
      paymentMethod: filters.paymentMethod as any,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
    });

    type TripRows = Awaited<ReturnType<typeof read>>;
    // The first `size` trips. The API cuts every answer at MAX_ROWS, so a longer window comes in parts of
    // MAX_ROWS, and nothing is published before the last part is here (TG-390 R1). Null: a newer read started.
    const readWindow = async (size: number): Promise<TripRows | null> => {
      if (size <= MAX_ROWS) return read(0, size);
      const rows: TripRows = [];
      const seen = new Set<string>();
      for (let part = 0; rows.length < size; part += 1) {
        const chunk = await read(part, MAX_ROWS);
        if (!isCurrent()) return null;
        // A trip that arrived between two parts pushes the last one of a part into the next: one card per trip.
        for (const trip of chunk) {
          if (seen.has(trip.id)) continue;
          seen.add(trip.id);
          rows.push(trip);
        }
        if (chunk.length < MAX_ROWS) break;
      }
      return rows.slice(0, size);
    };

    try {
      const pages = mode === 'append' ? page + 1 : nextPageRef.current;
      if (mode === 'quiet' || (mode === 'append' && staleRef.current)) {
        let size = pages * PAGE_SIZE;
        let rows = await readWindow(size);
        if (!rows || !isCurrent()) return;
        // New trips on top push the last ones out: one page more, so none of those on screen leaves.
        const last = acceptedRef.current.rows.at(-1);
        if (last && rows.length === size && !rows.some((trip) => trip.id === last.id)) {
          size += PAGE_SIZE;
          rows = await readWindow(size);
          if (!rows || !isCurrent()) return;
        }
        setAccepted((prev) => ({ key, rows: keepReadSubsidies(rows, prev.key === key ? prev.rows : NO_TRIPS) }));
        nextPageRef.current = size / PAGE_SIZE;
        staleRef.current = false;
        setHasMore(rows.length === size);
        setError(null);
        setMoreError(null);
        return;
      }
      const data = await read(page, PAGE_SIZE);
      if (!isCurrent()) return;
      setAccepted((prev) => {
        // A first page (replace or refresh) replaces the list and binds it to
        // the selection it was read for.
        if (mode !== 'append') return { key, rows: data };
        // A page is appended only to the first page of its own selection.
        if (prev.key !== key) return prev;
        // One card per trip: a page can repeat a trip when a newer one was
        // added between pages.
        const seen = new Set(prev.rows.map((trip) => trip.id));
        return { key, rows: [...prev.rows, ...data.filter((trip) => !seen.has(trip.id))] };
      });
      nextPageRef.current = page + 1;
      if (mode !== 'append') staleRef.current = false;
      setHasMore(data.length === PAGE_SIZE);
      setError(null);
      setMoreError(null);
    } catch (err) {
      console.error('Error fetching trips:', err);
      if (isCurrent()) {
        // TG-390: a page that did not come leaves the trips already here.
        if (mode === 'append') setMoreError(readErrorKey(err, 'driver/trips_more'));
        else if (mode !== 'quiet') setError(readErrorKey(err, 'driver/trips'));
      }
    } finally {
      if (isCurrent()) {
        if (mode === 'append') {
          appendingRef.current = false;
          setLoadingMore(false);
        } else {
          firstPagePendingRef.current = false;
          quietRef.current = false;
          setLoading(false);
          setRefreshing(false);
        }
      }
    }
  }, [driverProfileId, filters, selectionKey]);

  // A new driver or new filters: read the first page again.
  useEffect(() => {
    if (!driverProfileId) {
      generationRef.current += 1;
      appendingRef.current = false;
      firstPagePendingRef.current = false;
      quietRef.current = false;
      setAccepted({ key: selectionKey, rows: NO_TRIPS });
      setHasMore(false);
      setLoading(false);
      setLoadingMore(false);
      setRefreshing(false);
      return;
    }
    readTrips('replace');
  }, [driverProfileId, readTrips, selectionKey]);

  // The cards on screen and the rows "Exportar CSV" writes: only the first
  // page accepted for the current driver and filters, and its appended pages.
  const isAcceptedSelection = accepted.key === selectionKey;
  const trips = isAcceptedSelection ? accepted.rows : NO_TRIPS;
  const exportableTrips = isAcceptedSelection && !loading && !error ? accepted.rows : NO_TRIPS;
  const canExport = exportableTrips.length > 0;

  // TG-36: what TriciGo paid for a discount could not be read, so those trips have no "Ganaste".
  // Only that is asked again: the list stays as it is.
  const [readingSubsidies, setReadingSubsidies] = useState(false);
  const unreadSubsidies = (trips as PaidTrip[]).filter((trip) => isPaidTrip(trip) && trip.promo_subsidy_cup === null);
  const retrySubsidies = async () => {
    setReadingSubsidies(true);
    const read = new Map((await driverService.withPromoSubsidy(unreadSubsidies)).map((trip) => [trip.id, trip.promo_subsidy_cup]));
    setReadingSubsidies(false);
    // By trip, and only where it is missing: whatever the list is by now, the amount is that trip's.
    setAccepted((prev) => ({
      ...prev,
      rows: (prev.rows as PaidTrip[]).map((trip) => (trip.promo_subsidy_cup === null && read.has(trip.id)
        ? { ...trip, promo_subsidy_cup: read.get(trip.id) } : trip)),
    }));
  };

  // Nothing that answers after the screen is gone writes to it.
  useEffect(() => () => { generationRef.current += 1; }, []);

  // Stale-on-mount: this is a tab (stays mounted). Read the pages on screen again with the
  // current filters on focus / app foreground — a just-completed trip should appear
  // without a full restart. The first focus comes with the mount, which the
  // effect above already reads.
  const focusedOnceRef = useRef(false);
  const refetchTrips = useCallback(() => {
    if (!focusedOnceRef.current) {
      focusedOnceRef.current = true;
      return;
    }
    const { key, rows } = acceptedRef.current;
    readTrips(key === selectionKey && rows.length > 0 && !error ? 'quiet' : 'replace');
  }, [readTrips, selectionKey, error]);
  useRefreshOnFocus(refetchTrips);
  // TG-102: one rate per screen. Every card's dollar figure uses this one read of
  // today's confirmed rate (the wallet's source), never each ride's stored rate.
  const [usdCupRate, refreshUsdCupRate, rateFromElToque] = useWalletExchangeRate(driverProfileId, exchangeRateService.getConfirmedRate);
  useRefreshOnFocus(refreshUsdCupRate);
  // R1-03: a profile that arrives after the screen mounted loads the trips (effect above) but the
  // focus already ran with no profile: read the rate when the profile id changes, not on mount.
  const rateProfileRef = useRef(driverProfileId);
  useEffect(() => {
    if (rateProfileRef.current === driverProfileId) return;
    rateProfileRef.current = driverProfileId;
    refreshUsdCupRate();
  }, [driverProfileId, refreshUsdCupRate]);
  // Retry reads the first page right away (the focus guard does not apply), and
  // "Reintentar" reads today's rate again with the trips (TG-102 R1-03).
  const retryTrips = useCallback(() => {
    readTrips('replace');
    refreshUsdCupRate();
  }, [readTrips, refreshUsdCupRate]);

  const handleFilterChange = useCallback((newFilters: HistoryFilterState) => {
    setFilters(newFilters);
  }, []);

  const handleExportCSV = useCallback(async () => {
    if (!canExport) return;
    try {
      const csv = generateHistoryCSV(exportableTrips, 'es');
      const cacheDir = FileSystem.cacheDirectory;
      if (!cacheDir) {
        Alert.alert(
          t('common.error', { defaultValue: 'Error' }),
          t('common.storage_unavailable', { defaultValue: 'No se puede acceder al almacenamiento' }),
        );
        return;
      }
      const fileUri = cacheDir + 'historial_viajes.csv';
      await FileSystem.writeAsStringAsync(fileUri, csv, { encoding: FileSystem.EncodingType.UTF8 });
      await Sharing.shareAsync(fileUri, { mimeType: 'text/csv', dialogTitle: t('trips_history.export_dialog_title', { defaultValue: 'Exportar historial' }) });
    } catch (err) {
      console.error('Error exporting CSV:', err);
      Alert.alert(
        t('common:errors.title', { defaultValue: 'Error' }),
        t('trips.export_failed', { defaultValue: 'No se pudo exportar el CSV' }),
      );
    }
  }, [canExport, exportableTrips, t]);

  const listRef = useRef<FlatList<PaidTrip>>(null);
  const draggedRef = useRef(false);
  const loadMore = useCallback(() => {
    draggedRef.current = false;
    if (hasMore) readTrips('append');
  }, [hasMore, readTrips]);

  // The notice is taller than the button it replaces, and the tab bar covered "Reintentar". Not when
  // the driver moved the list while it was loading: they are reading something else.
  const moreFailed = Boolean(moreError) && !loadingMore;
  useEffect(() => {
    if (!moreFailed || draggedRef.current) return;
    const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 100);
    return () => clearTimeout(timer);
  }, [moreFailed]);

  // Pull-to-refresh reads the rate again too (TG-102 R1-03).
  const onRefresh = useCallback(() => {
    readTrips('refresh');
    refreshUsdCupRate();
  }, [readTrips, refreshUsdCupRate]);

  // ── Trip card render (Cuban Modern) ────────────────────────────────
  // elTOQUE's terms ask to be named: once in the list, under the first dollars its rate gives (TG-489).
  const sourceTripId = rateFromElToque
    ? trips.find((trip) => !isPaidTrip(trip) && rideCharge(trip).kind !== 'not_charged')?.id : undefined;
  const renderItem = useCallback(({ item }: { item: PaidTrip }) => {
    // A disputed trip was paid when it completed: it shows its earnings like a
    // completed one, with its own pill.
    const isCompleted = isPaidTrip(item);
    const rowStatus = tripHistoryStatus(item.status);
    const netEarningsCup = isCompleted ? tripNetEarnings(item, commissionRate) : null;
    // What a trip that was not paid says is rideCharge's, as its detail (TG-123): its cancellation fee,
    // or that nothing was charged, never the estimate as if it had been.
    const charge = rideCharge(item);
    const chargedCup = isCompleted ? riderChargedTotal(item) : charge.cup;
    const primaryUsd = isUsableUsdCupRate(usdCupRate) ? chargedCup / usdCupRate : null;
    // TG-109: a figure that is still an estimate says so.
    const chargeLabel = !isCompleted && charge.kind === 'estimated' ? t('common:ride_charge.estimated') : null;
    const deduction = item.quota_deduction_amount ?? 0;
    // TG-102 R1-02: the trip's amounts in its unit, as the trip summary and the detail (driverRideUnit).
    const unpaidText = charge.kind === 'not_charged'
      ? t('common:ride_charge.not_charged')
      : charge.kind === 'cancellation_fee'
        ? `${t('common:ride_charge.cancellation_fee')}: ${driverRideAmount(item, charge.cup)}`
        : driverRideAmount(item, charge.cup);
    const statusColor = TRIP_STATUS_COLORS[rowStatus].tint;
    const statusDarker = TRIP_STATUS_COLORS[rowStatus][isDark ? 'textDark' : 'text'];
    const statusLabel = tripStatusLabel(rowStatus);
    const dayLabel = getRelativeDay(item.created_at, t('common.today'), t('common.yesterday'));
    const timeLabel = formatTime(item.created_at).replace(/^0(?=\d:)/, '');

    return (
      <Pressable
        onPress={() => router.push(`/trip/${item.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`${statusLabel}, ${item.pickup_address} → ${item.dropoff_address}, ${
          isCompleted
            ? t('trips_history.you_earned', { defaultValue: 'Ganaste' }) + ' ' + (netEarningsCup === null ? t('earnings.amount_unread') : driverRideAmount(item, netEarningsCup))
            : [chargeLabel, unpaidText].filter(Boolean).join(' ')
        }, ${dayLabel} · ${timeLabel}`}
        style={({ pressed }) => [
          {
            marginHorizontal: SCREEN_GUTTER,
            marginBottom: 16,
            backgroundColor: palette.bg.elev1,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: CARD_EDGE,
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
          }}
        >
          <Text style={{ color: palette.ink.secondary, fontSize: 12, fontWeight: '600', flex: 1 }}>
            {dayLabel} · {timeLabel}
          </Text>
          <View
            style={{
              backgroundColor: `${statusColor}22`,
              borderRadius: 9999,
              paddingHorizontal: 10,
              paddingVertical: 3,
            }}
          >
            <Text
              style={{
                color: statusDarker,
                fontSize: 10,
                fontWeight: '800',
                textTransform: 'uppercase',
                letterSpacing: 0.6,
              }}
            >
              {statusLabel}
            </Text>
          </View>
        </View>

        {/* Pickup → dropoff */}
        <View style={{ flexDirection: 'row', paddingHorizontal: 14, paddingBottom: 12 }}>
          {/* Markers column */}
          <View style={{ width: 12, alignItems: 'center', paddingTop: 5 }}>
            <View style={{ width: 9, height: 9, borderRadius: 4.5, backgroundColor: '#22C55E' }} />
            <View
              style={{ width: 2, flex: 1, backgroundColor: palette.line, marginVertical: 3, minHeight: 16 }}
            />
            <View style={{ width: 9, height: 9, borderRadius: 2, backgroundColor: colors.brand.orange }} />
          </View>
          {/* Addresses */}
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={{ color: palette.ink.primary, fontSize: 14, fontWeight: '500' }} numberOfLines={1}>
              {item.pickup_address}
            </Text>
            <View style={{ height: 14 }} />
            <Text style={{ color: palette.ink.primary, fontSize: 14, fontWeight: '500' }} numberOfLines={1}>
              {item.dropoff_address}
            </Text>
          </View>
        </View>

        {/* Earnings row — its top line is inset, so it stays inside the card */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            marginHorizontal: 14,
            paddingTop: 12,
            paddingBottom: 14,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: palette.line,
          }}
        >
          <View style={{ flex: 1 }}>
            {isCompleted ? (
              <>
                <Text
                  style={{
                    color: palette.ink.secondary,
                    fontSize: 10,
                    fontWeight: '700',
                    textTransform: 'uppercase',
                    letterSpacing: 0.8,
                    marginBottom: 2,
                  }}
                >
                  {t('trips_history.you_earned', { defaultValue: 'Ganaste' })}
                </Text>
                <Text
                  style={{
                    color: palette.ink.primary,
                    fontFamily: 'Inter_800ExtraBold',
                    fontSize: 20,
                    letterSpacing: -0.5,
                    ...TABULAR,
                  }}
                >
                  {netEarningsCup === null ? '—' : driverRideAmount(item, netEarningsCup)}
                </Text>
                <Text
                  style={{
                    color: palette.ink.subtle,
                    fontSize: 11,
                    marginTop: 3,
                    ...TABULAR,
                  }}
                >
                  {t('trips_history.charged_to_client', { defaultValue: 'Cobrado al cliente' })}: {driverRideAmount(item, chargedCup)}
                </Text>
                {(item.tip_amount ?? 0) > 0 && (
                  <Text style={{ color: TRIP_STATUS_COLORS.completed[isDark ? 'textDark' : 'text'], fontSize: 11, fontWeight: '600', marginTop: 2, ...TABULAR }}>
                    {t('trips_history.tip_included', { defaultValue: 'Incluye propina' })} +{driverRideAmount(item, item.tip_amount ?? 0)}
                  </Text>
                )}
                {(item.promo_subsidy_cup === null || (item.promo_subsidy_cup ?? 0) > 0) && (
                  <Text style={{ color: palette.ink.secondary, fontSize: 11, fontWeight: '600', marginTop: 2, ...TABULAR }}>
                    {t('trip.promo_subsidy')}: {item.promo_subsidy_cup == null ? t('earnings.amount_unread') : `+${driverRideAmount(item, item.promo_subsidy_cup)}`}
                  </Text>
                )}
              </>
            ) : (
              <>
                {chargeLabel && (
                  <Text style={{ color: palette.ink.secondary, fontSize: 11, marginBottom: 2 }}>{chargeLabel}</Text>
                )}
                <Text
                  style={{
                    color: palette.ink.primary,
                    fontFamily: 'Inter_700Bold',
                    fontSize: 18,
                    ...TABULAR,
                  }}
                >
                  {unpaidText}
                </Text>
                {primaryUsd !== null && charge.kind !== 'not_charged' && <Text style={{ color: palette.ink.subtle, fontSize: 11, marginTop: 3, ...TABULAR }}>
                  ≈ {formatUSDWithCode(primaryUsd)}
                </Text>}
                {primaryUsd !== null && item.id === sourceTripId && <Text style={{ color: palette.ink.secondary, fontSize: 11, marginTop: 2 }}>
                  {t('common:wallet.rate_source', { defaultValue: 'Tasa informal de elTOQUE' })}
                </Text>}
              </>
            )}
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            {deduction > 0 && (
              <Text style={{ color: '#EF4444', fontSize: 11, fontWeight: '700', marginBottom: 4, ...TABULAR }}>
                −{formatTRC(deduction)}
              </Text>
            )}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: palette.bg.elev2,
                borderRadius: 9999,
                paddingHorizontal: 8,
                paddingVertical: 3,
              }}
            >
              <Ionicons
                name={item.payment_method === 'cash' ? 'cash-outline' : 'wallet-outline'}
                size={11}
                color={palette.ink.secondary}
                style={{ marginRight: 4 }}
              />
              <Text style={{ color: palette.ink.secondary, fontSize: 11, fontWeight: '600' }}>
                {paymentMethodLabel(t, item.payment_method)}
              </Text>
            </View>
          </View>
        </View>
      </Pressable>
    );
  }, [t, commissionRate, palette, CARD_SHADOW, CARD_EDGE, isDark, tripStatusLabel, usdCupRate, sourceTripId]);

  // ── Stagger entrance — header (0) + filters (1) + list area (2) ────
  const fadeAnim = useRef([
    new Animated.Value(0),
    new Animated.Value(0),
    new Animated.Value(0),
  ]).current;
  // Re-trigger on every first-page read (filter change, refresh).
  useEffect(() => {
    fadeAnim.forEach((a) => a.setValue(0));
    Motion.stagger(
      80,
      fadeAnim.map((a) =>
        Motion.timing(a, {
          toValue: 1,
          duration: 360,
          useNativeDriver: true,
          easing: Easing.out(Easing.cubic),
        }),
      ),
    ).start();
  }, [loading, fadeAnim]);

  const sectionStyle = (idx: number) => ({
    opacity: fadeAnim[idx]!,
    transform: [
      {
        translateY: fadeAnim[idx]!.interpolate({
          inputRange: [0, 1],
          outputRange: [10, 0],
        }),
      },
    ],
  });

  return (
    <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} edges={screenEdges} padded={false}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingTop: SCREEN_HEADER_TOP }}>
        {/* Header — title + CSV export */}
        <Animated.View
          style={[
            sectionStyle(0),
            {
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: SCREEN_GUTTER,
              marginBottom: 12,
            },
          ]}
        >
          {/* It shrinks: with a larger system font it wraps instead of pushing the button out. */}
          <ScreenTitle style={{ flexShrink: 1 }}>{t('trips_history.title', { defaultValue: 'Mis viajes' })}</ScreenTitle>
          {canExport && (
            <Pressable
              onPress={handleExportCSV}
              // TG-336: a style function lost its box on the phone (18 x 18.5 dp).
              // The Pressable is a plain 44 dp area; the 40 dp tile is inside.
              style={EXPORT_TOUCH}
              accessibilityRole="button"
              accessibilityLabel={t('trips_history.export_csv', { defaultValue: 'Exportar CSV' })}
            >
              {({ pressed }) => (
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    backgroundColor: palette.bg.elev2,
                    alignItems: 'center',
                    justifyContent: 'center',
                    transform: [{ scale: pressed ? 0.94 : 1 }],
                  }}
                >
                  <Ionicons name="download-outline" size={18} color={palette.ink.secondary} />
                </View>
              )}
            </Pressable>
          )}
        </Animated.View>

        {/* HistoryFilters (shared) — intacto */}
        <Animated.View style={[sectionStyle(1), { paddingHorizontal: SCREEN_GUTTER }]}>
          <HistoryFilters
            filters={filters}
            onFilterChange={handleFilterChange}
            serviceTypes={serviceTypes}
            paymentMethods={paymentMethods}
            labels={filterLabels}
          />
        </Animated.View>

        {/* List area */}
        <Animated.View style={[sectionStyle(2), { flex: 1, marginTop: 8 }]}>
          {error && !loading ? (
            <View style={{ paddingHorizontal: SCREEN_GUTTER }}>
              <ErrorState
                title={t('trips_history.error_title', { defaultValue: 'Error al cargar viajes' })}
                description={t(error)}
                // Retry reads the first page itself. It used to be `setPage(0)`,
                // but `page` was already 0 on an initial-load failure, so React
                // bailed out and the effect never re-ran. Nothing refetched: the driver was left with
                // `error=null, loading=false, trips=[]`, which renders the
                // empty state — and since the default filter is
                // `{status:['completed']}` that reads "Sin resultados · No hay
                // viajes que coincidan con los filtros", blaming their filters
                // for a network failure. Only leaving the tab and coming back
                // (useRefreshOnFocus) actually recovered the list.
                onRetry={retryTrips}
                retryLabel={t('common.retry', { defaultValue: 'Reintentar' })}
              />
            </View>
          ) : loading || !isAcceptedSelection ? (
            <View style={{ paddingHorizontal: SCREEN_GUTTER }}>
              {Array.from({ length: 5 }).map((_, i) => (
                <View
                  key={i}
                  style={{
                    height: 130,
                    borderRadius: 16,
                    backgroundColor: palette.bg.elev1,
                    marginBottom: 12,
                    paddingHorizontal: 16,
                    justifyContent: 'center',
                    opacity: 1 - i * 0.12,
                  }}
                >
                  <SkeletonListItem />
                </View>
              ))}
            </View>
          ) : (
            <FlatList
              ref={listRef}
              data={trips}
              onScrollBeginDrag={() => { draggedRef.current = true; }}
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
              contentContainerStyle={{ paddingBottom: 24 }}
              ListHeaderComponent={unreadSubsidies.length > 0 ? (
                <View style={{ paddingHorizontal: SCREEN_GUTTER, marginBottom: 16 }}>
                  <SubsidyUnreadNotice color={palette.ink.secondary} retrying={readingSubsidies} onRetry={retrySubsidies} />
                </View>
              ) : null}
              ListEmptyComponent={
                Object.values(filters).some((v) => v !== undefined && v !== null && v !== '') ? (
                  <View style={{ paddingHorizontal: SCREEN_GUTTER, marginTop: 24 }}>
                    <EmptyState
                      icon="filter-outline"
                      title={t('trips_history.no_results_title', { defaultValue: 'Sin resultados' })}
                      description={t('trips_history.no_results_description', {
                        defaultValue: 'No hay viajes que coincidan con los filtros seleccionados.',
                      })}
                      action={{
                        label: t('trips_history.clear_filters', { defaultValue: 'Limpiar filtros' }),
                        onPress: () => setFilters({}),
                      }}
                    />
                  </View>
                ) : (
                  <View style={{ paddingHorizontal: SCREEN_GUTTER, marginTop: 24 }}>
                    <EmptyState
                      icon="car-outline"
                      title={t('trips_history.no_trips_title', { defaultValue: 'Aún no has hecho viajes' })}
                      description={t('trips_history.no_trips_description', {
                        defaultValue: 'Cuando completes tu primer viaje aparecerá aquí con todos los detalles.',
                      })}
                      action={{
                        label: t('trips_history.go_online_cta', { defaultValue: 'Ir a Inicio' }),
                        onPress: () => router.push('/(tabs)'),
                      }}
                    />
                  </View>
                )
              }
              ListFooterComponent={
                moreError && !loadingMore ? (
                  <View style={{ paddingHorizontal: SCREEN_GUTTER }}>
                    <ErrorState
                      title={t('trips_history.error_title')}
                      description={t(moreError)}
                      onRetry={loadMore}
                    />
                  </View>
                ) : hasMore && trips.length > 0 ? (
                  <View style={{ paddingHorizontal: SCREEN_GUTTER, marginTop: 8, marginBottom: 24 }}>
                    <Button
                      title={t('trips_history.load_more')}
                      variant="outline"
                      size="sm"
                      onPress={loadMore}
                      loading={loadingMore}
                      disabled={refreshing}
                    />
                  </View>
                ) : null
              }
            />
          )}
        </Animated.View>
      </View>
    </Screen>
  );
}

export default function TripsScreen() {
  return <NativeTripsScreen />;
}
