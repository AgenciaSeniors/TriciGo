import { TripActionFeedback } from '@/components/trip/TripActionFeedback';
import { TripNotice } from '@/components/trip/TripNotice';
import { getDriverOnlineStatus } from '@/lib/connectivity';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Pressable,
  FlatList,
  Animated,
  AppState,
  useWindowDimensions,
  StyleSheet,
  Platform,
  Linking,
  Text as RNText,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@tricigo/i18n';
import { driverService, getSupabaseClient, walletService, useFeatureFlag, trackValidationEvent, serverNowMs, rideOfferService } from '@tricigo/api';
import {
  cubaTimeZone,
  HAVANA_CENTER,
  trackEvent,
  haversineDistance,
  logger,
  getErrorMessage,
  triggerHaptic,
  havanaMidnightUtc,
  emailNoticeVisible,
  formatTime,
} from '@tricigo/utils';
import { useSystemDropNotice } from '@/hooks/useSystemDropNotice';
import { openNavigation } from '@/utils/navigation';
import { PAID_TRIP_STATUSES } from '@/utils/tripHistoryStatus';
import { homeEarnings } from '@/utils/tripNetEarnings';
import { vehicleShortLabel } from '@/lib/vehicleLabel';
import { useLocationStore } from '@/stores/location.store';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import { HomeHeader } from '@/components/HomeHeader';
import { homeCreditRefreshKey, useHomeCredit } from '@/hooks/useHomeCredit';
import { lastRideSeq, useLastRideStore } from '@/stores/lastRide.store';
import { homeLastRideNet, reliableRideNet } from '@/utils/lastRideEarning';
import { homeMapControlsLayout, homeMapInsets, homeTabBarHeight } from '@/utils/homeSheet';
import { AUTO_NAV_SECONDS, autoNavStep, type HomeNoticeKey } from '@/utils/homeNotice';
import { latestRead } from '@/utils/latestRead';
import { useCoverHome, useHomeCovered } from '@/stores/homeCover.store';
import { tripSheetTopInset } from '@/utils/tripSheet';
import { useNotificationUnreadCount } from '@/hooks/useNotificationUnreadCount';
import { useDriverRideStore } from '@/stores/ride.store';
import { rejectOfferInBackground } from '@/utils/rejectOffer';
import {
  useDriverRideInit,
  useIncomingRequests,
  useDriverRideActions,
} from '@/hooks/useDriverRide';
import { IncomingRideCard } from '@/components/IncomingRideCard';
import { DriverTripView, useActiveTripMapData } from '@/components/DriverTripView';
import { HomeBottomSheet } from '@/components/HomeBottomSheet';
import { MapRoundButton } from '@/components/MapRoundButton';
import { LocationPermissionSheet } from '@/components/LocationPermissionSheet';
import { setDriverAvailability, useDriverLocationTracking } from '@/hooks/useDriverLocation';
import { useSystemOfflineRecovery } from '@/hooks/useSystemOfflineRecovery';
import { useOverlayBubble } from '@/hooks/useOverlayBubble';
import { isDriverOverlayAvailable } from '../../modules/driver-overlay';
import { maybePromptOverlay } from '@/lib/overlayPrompt';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useDeliveryMode } from '@/hooks/useDeliveryMode';
import { useOfferPause } from '@/hooks/useOfferPause';
import { useEmailConfirmation } from '@/hooks/useEmailConfirmation';
import * as Location from 'expo-location';
import { LinearGradient } from 'expo-linear-gradient';
import { useDemandHotspots } from '@/hooks/useDemandHotspots';
import { usePopularLocations } from '@/hooks/usePopularLocations';
import { useNearbyDrivers } from '@/hooks/useNearbyDrivers';
import { useTestVehicles } from '@/hooks/useTestVehicles';
import { useSmartSuggestion } from '@/hooks/useSmartSuggestion';
import { useSelfieCheck } from '@/hooks/useSelfieCheck';
import { useNotificationsBlocked } from '@/hooks/useNotificationsBlocked';
import { RideMapView } from '@/components/RideMapView';
import type { RideMapViewRef } from '@/components/RideMapView';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import type { Ride } from '@tricigo/types';
import { SubmitPoiSheet } from '@tricigo/ui';

type OwnVehicleType = 'auto' | 'moto' | 'triciclo' | 'confort' | 'bicicleta';

// Map a raw vehicles.type string to the marker slug. Module-scoped so it can be
// reused by the cache-hydration and the network-refetch paths without changing
// identity.
function mapOwnVehicleType(raw?: string | null): OwnVehicleType | undefined {
  if (!raw) return undefined;
  const t = String(raw).toLowerCase();
  if (t.startsWith('auto_confort') || t === 'confort') return 'confort';
  if (t.startsWith('auto')) return 'auto';
  if (t.startsWith('moto')) return 'moto';
  if (t.startsWith('triciclo')) return 'triciclo';
  if (t.startsWith('bicicleta')) return 'bicicleta';
  return undefined;
}

// Per-driver cache of the resolved vehicle marker type. The type only comes
// from a network fetch (getVehicle); caching it makes the correct marker show
// instantly on next launch and — crucially — offline, instead of falling back
// to the neutral dot whenever that one fetch fails on a flaky network.
const OWN_VEHICLE_TYPE_CACHE_KEY = (driverId: string) => `driver_own_vehicle_type_v1:${driverId}`;

// Consecutive failed heartbeats before we tell the driver. Beats are 2 min
// apart, so 3 ≈ 6 min — enough to ride out a single flaky-4G blip, early
// enough to react before the auto-offline cron pulls them at 10 min
// (`driver_offline_after_minutes`).
const HEARTBEAT_WARN_AFTER = 3;

// BUG-218: dedicated wrapper for the active-trip map render.
// `useActiveTripMapData()` is a hook (calls `useDriverRideStore`,
// `useRoutePolyline`, etc.) so it must live at component top level.
// Splitting it into a separate component keeps the parent screen
// from running these hooks during the idle/online phase.
function ActiveTripMap({
  mapRef,
  driverLocation,
  onRecenter,
  screenHeight,
  followMode,
  onUserInteraction,
}: {
  mapRef: React.RefObject<RideMapViewRef | null>;
  driverLocation: { latitude: number; longitude: number } | null;
  onRecenter: () => void;
  screenHeight: number;
  followMode: boolean;
  onUserInteraction: () => void;
}) {
  const { pickupLocation, dropoffLocation, riderLocation, routeCoordinates, waypointLocations, waypointStatuses } = useActiveTripMapData();
  const activeTrip = useDriverRideStore((s) => s.activeTrip);
  const rideStatus = activeTrip?.status ?? null;
  // BUG-258: driver marker wasn't rotating during turns because this
  // component never passed `driverHeading` to <RideMapView>. The store
  // already has the latest heading from useDriverLocation; we just need
  // to read it and forward it. Without this, RideMapView line 991 was
  // always rotating to 0deg (the `??` fallback).
  const driverHeading = useLocationStore((s) => s.heading);
  // BUG-218 (b): vehicleType for driver marker derived from ride.service_type.
  // The previous hardcoded "triciclo" was wrong for drivers with auto/moto/confort.
  const vehicleType = useMemo(() => {
    const slug = activeTrip?.service_type ?? '';
    if (slug.startsWith('auto_confort')) return 'confort';
    if (slug.startsWith('auto_')) return 'auto';
    if (slug.startsWith('moto_')) return 'moto';
    if (slug.startsWith('triciclo_')) return 'triciclo';
    if (slug.startsWith('bicicleta_')) return 'bicicleta';
    // BUG-vehicle-type-mismatch: an unknown/empty service_type must NOT
    // silently render the driver as a car. Return undefined so the map
    // draws a neutral marker instead of defaulting to the almendrón.
    return undefined;
  }, [activeTrip?.service_type]);
  return (
    <RideMapView
      ref={mapRef}
      driverLocation={driverLocation}
      driverHeading={driverHeading}
      pickupLocation={pickupLocation}
      dropoffLocation={dropoffLocation}
      riderLocation={riderLocation}
      routeCoordinates={routeCoordinates}
      waypointLocations={waypointLocations}
      waypointStatuses={waypointStatuses}
      height={screenHeight}
      darkStyle
      onRecenter={onRecenter}
      vehicleType={vehicleType}
      followMode={followMode}
      onUserInteraction={onUserInteraction}
      // BUG-267 v3 — drive the per-status cinematic camera profile
      // (zoom/pitch tailored to accepted → in_progress).
      rideStatus={rideStatus}
    />
  );
}

// ─── Home screen ─────────────────────────────────────────────────────────────
function NativeDriverHomeScreen() {
  const { t } = useTranslation('driver');
  const insets = useSafeAreaInsets();
  const offerFailure = useDriverRideStore((s) => s.offerFailure);
  const { profile, isOnline, setOnline, setShiftChangeInFlight } = useDriverStore();
  const user = useAuthStore((s) => s.user);
  // TG-110 m2 B1: the money on the home belongs to the account the session is on now. useAuth
  // moves the session (sessionUserId) before the new account's user and profile load; until then
  // the stores still hold the previous account, whose balance, earnings and last ride must not
  // show. undefined: no session known yet (the stores are the source, as before the listener).
  const sessionUserId = useAuthStore((s) => s.sessionUserId);
  const homeUserId = user && (sessionUserId === undefined || sessionUserId === user.id) ? user.id : undefined;
  const homeProfileId = profile && homeUserId && profile.user_id === homeUserId ? profile.id : undefined;
  const activeTrip = useDriverRideStore((s) => s.activeTrip);
  const incomingRequests = useDriverRideStore((s) => s.incomingRequests);
  const removeRequest = useDriverRideStore((s) => s.removeRequest);
  const dismissRequest = useDriverRideStore((s) => s.dismissRequest);
  const [toggling, setToggling] = useState(false);
  // Blocking location-permission sheet: shown instead of a dead-end toast when
  // the driver taps "Conectarme" without location permission.
  const [showLocationSheet, setShowLocationSheet] = useState(false);
  const [isIneligible, setIsIneligible] = useState(false);
  const [isOnBreak, setIsOnBreak] = useState(false);
  const [togglingBreak, setTogglingBreak] = useState(false);
  const notifCenterEnabled = useFeatureFlag('notification_center_enabled');
  const [serviceConfigs, setServiceConfigs] = useState<Record<string, { base_fare_cup: number; per_km_rate_cup: number; per_minute_rate_cup: number; min_fare_cup: number }>>({});

  // HF-1: Heartbeat failure counter
  const heartbeatFailCountRef = useRef(0);

  // OMEGA: Auto-navigation countdown to hot zone
  const [navCountdown, setNavCountdown] = useState<number | null>(null);
  const navCancelledRef = useRef(false);

  // OMEGA: Online time tracking for earnings per hour
  const [onlineSince, setOnlineSince] = useState<number | null>(null);

  // DE-2.3: Idle time tracking for demand nudge
  const [idleSince, setIdleSince] = useState<number | null>(null);
  const [idleMinutes, setIdleMinutes] = useState(0);
  const [nearestHotZone, setNearestHotZone] = useState<{ lat: number; lng: number; distance: number } | null>(null);

  // DE-1.2: Preferred navigation memory (default: in-app map)
  const [preferredNav, setPreferredNav] = useState<'inapp' | 'external'>('inapp');

  useEffect(() => {
    AsyncStorage.getItem('preferred_nav').then((val) => {
      if (val === 'inapp' || val === 'external') setPreferredNav(val);
    }).catch(() => {});
  }, []);

  // BUG-216: One-time migration — clear stale 'external' default from earlier installs
  useEffect(() => {
    AsyncStorage.getItem('preferred_nav_migrated_v2').then((flag) => {
      if (flag !== '1') {
        AsyncStorage.setItem('preferred_nav', 'inapp').catch(() => {});
        AsyncStorage.setItem('preferred_nav_migrated_v2', '1').catch(() => {});
        setPreferredNav('inapp');
      }
    }).catch(() => {});
  }, []);

  // DT-2: Today's earnings state. m2 B1: each figure carries the driver it was read for, and is
  // shown only for the profile the session owns now (a late answer of another account never is).
  // m3 B3: with each ride's figure (by id) and the last-ride write it started after (lastRideSeq).
  // The figure also carries the Havana day it was read for. null until a read of this driver and this
  // day answers, and `amount` null when it could not be read (TG-36): neither is "0 CUP".
  const [todayRead, setTodayEarnings] = useState<{
    driverId: string; day: string; amount: number | null; trips: number | null; since: number; nets: Record<string, number | null>;
  } | null>(null);
  const [earningsDay, setEarningsDay] = useState(() => havanaMidnightUtc().toISOString());
  const todayEarnings = useMemo(
    () => (todayRead && todayRead.driverId === homeProfileId && todayRead.day === earningsDay
      ? { amount: todayRead.amount, trips: todayRead.trips }
      : null),
    [todayRead, homeProfileId, earningsDay],
  );
  const [earningsAttempt, setEarningsAttempt] = useState(0);
  const retryEarnings = useCallback(() => setEarningsAttempt((n) => n + 1), []);
  // V2: Yesterday's earnings — fed into HomeBottomSheet for storytelling
  // ("Ayer ganaste $X · N viajes" + "+18% vs ayer" comparison).
  const [yesterdayRead, setYesterdayEarnings] = useState<
    { driverId: string; day: string; amount: number | null; trips: number } | null
  >(null);
  const yesterdayEarnings = useMemo(
    () => (yesterdayRead && yesterdayRead.driverId === homeProfileId && yesterdayRead.day === earningsDay
      ? { amount: yesterdayRead.amount, trips: yesterdayRead.trips }
      : null),
    [yesterdayRead, homeProfileId, earningsDay],
  );

  // DT-2: Crossfade animation for trip transitions
  const tripFadeAnim = useRef(new Animated.Value(1)).current;
  const prevHadTrip = useRef(!!activeTrip);

  // ── HomeBottomSheet animations ──
  // V2: ring1/2/3, radarSweep and searchPulse refs were dropped together with
  // the "Ignition Portal" CTA, the radar sweep gradient, and the address-bar
  // pulse. The new HomeBottomSheet only needs ctaScaleAnim for press feedback.
  const ctaScaleAnim = useRef(new Animated.Value(1)).current;

  // Map ref for imperative camera control
  const mapRef = useRef<RideMapViewRef>(null);

  // BUG-218: own vehicle type for the IDLE map marker (was hardcoded
  // "triciclo"). Maps DriverProfile vehicle.type → marker icon slug.
  // BUG-vehicle-type-mismatch: default is `undefined` (unknown), NOT 'auto'.
  // Drivers whose vehicle isn't registered/verified yet (getVehicle → null)
  // were being drawn as a car; now they get a neutral marker until the real
  // type resolves.
  const [ownVehicleType, setOwnVehicleType] = useState<OwnVehicleType | undefined>(undefined);
  // 00745: "Trabajas con: Moto · P481516" under "Conectarme". null = none chosen, or not known yet.
  const [workVehicleLabel, setWorkVehicleLabel] = useState<string | null>(null);
  // Only the last read counts: a late answer must not put back the vehicle he worked with before.
  const lastVehicleRead = useRef(0);

  // Refetch the vehicle type from the network and persist it. Stable identity
  // (keyed on profile.id) so it can be wired to focus/foreground retries.
  const refetchOwnVehicleType = useCallback(() => {
    const id = profile?.id;
    if (!id) return;
    const read = ++lastVehicleRead.current;
    driverService.getVehicle(id).then((vehicle) => {
      if (read !== lastVehicleRead.current) return;
      const mapped = mapOwnVehicleType(vehicle?.type);
      if (mapped) {
        setOwnVehicleType(mapped);
        AsyncStorage.setItem(OWN_VEHICLE_TYPE_CACHE_KEY(id), mapped).catch(() => {});
      }
      // On null/unknown we keep the last known value (cache) rather than
      // downgrading to the neutral marker on a transient empty read.
      // The line under "Conectarme" follows the answer: no chosen vehicle, no line.
      setWorkVehicleLabel(vehicle ? vehicleShortLabel(vehicle, t) : null);
    }).catch(() => { /* offline/transient → keep cached value, retry on focus */ });
  }, [profile?.id, t]);

  // BUG (driver-map): the vehicle type was fetched once with no retry and no
  // cache. If that single request failed on a flaky network, `ownVehicleType`
  // stayed undefined and the marker fell back to the neutral blue dot for the
  // WHOLE session (it never recovered — the effect only re-ran on profile.id).
  // That's why the triciclo icon showed "sometimes": it depended purely on
  // whether that one fetch happened to succeed at launch. Fix: hydrate from a
  // per-driver cache immediately (instant + offline), then refresh.
  useEffect(() => {
    const id = profile?.id;
    if (!id) return;
    let cancelled = false;
    AsyncStorage.getItem(OWN_VEHICLE_TYPE_CACHE_KEY(id)).then((cached) => {
      const mapped = mapOwnVehicleType(cached);
      // `prev ?? mapped` so a fresh network result already set never gets
      // clobbered by the slower cache read.
      if (!cancelled && mapped) setOwnVehicleType((prev) => prev ?? mapped);
    }).catch(() => {});
    refetchOwnVehicleType();
    return () => { cancelled = true; };
  }, [profile?.id, refetchOwnVehicleType]);

  // Retry when the app returns to the foreground / the Inicio tab regains focus,
  // so a fetch that failed while offline recovers without an app restart.
  useRefreshOnFocus(refetchOwnVehicleType);

  const { mode: deliveryMode, saving: deliveryModeSaving, setDeliveriesOnly } = useDeliveryMode();

  // And once online: the server lets him change vehicle only offline, so this
  // read is the one he works with, whatever a change without an answer ended in.
  useEffect(() => {
    if (isOnline) refetchOwnVehicleType();
  }, [isOnline, refetchOwnVehicleType]);

  // Fetch service type configs once for fare calculation
  useEffect(() => {
    getSupabaseClient()
      .from('service_type_configs')
      .select('slug, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup')
      .eq('is_active', true)
      .then(({ data }) => {
        if (data) {
          const map: Record<string, { base_fare_cup: number; per_km_rate_cup: number; per_minute_rate_cup: number; min_fare_cup: number }> = {};
          for (const c of data) {
            map[c.slug] = { base_fare_cup: c.base_fare_cup, per_km_rate_cup: c.per_km_rate_cup, per_minute_rate_cup: c.per_minute_rate_cup, min_fare_cup: c.min_fare_cup };
          }
          setServiceConfigs(map);
        }
      });
  }, []);

  // Load initial break status from driver profile
  useEffect(() => {
    if (!profile) return;
    setIsOnBreak(!!(profile as any).is_on_break);
  }, [profile]);

  // A driver the system took offline while the app shows "En línea" is
  // reconnected (see useSystemOfflineRecovery). The heartbeat below feeds it.
  const offlineRecovery = useSystemOfflineRecovery(profile?.id);

  // HF-1: Heartbeat every 2 min while online
  useEffect(() => {
    if (!isOnline || !profile?.id) return;
    const sendHeartbeat = async () => {
      // supabase-js does NOT reject on a PostgREST error, and postgrest-js
      // catches transport failures and RESOLVES with an error object too — so
      // the `catch` below is effectively unreachable and the failure counter
      // never incremented. Inspect the result explicitly instead.
      //
      // `.select('id')` also separates "wrote the row" from "matched nothing":
      // under a degraded (anon) session the dp_update_own policy filters the
      // row out and PostgREST answers 204 with NO error, so the heartbeat can
      // fail forever while reporting success — and the cron then takes the
      // driver offline in ~10 min with no idea why.
      let failed: 'error' | 'zero_rows' | null = null;
      let failureDetail: string | undefined;
      try {
        const supabase = getSupabaseClient();
        // Server time, not the phone's: a phone an hour ahead (Cuba,
        // 2026-11-01) wrote heartbeats from the future. is_online and
        // auto_offline_at come back so the app notices when the server took
        // the driver offline while it still shows "En línea".
        const { data, error } = await supabase.from('driver_profiles')
          .update({ last_heartbeat_at: new Date(serverNowMs()).toISOString() })
          .eq('id', profile.id)
          .select('id, is_online, auto_offline_at');
        if (error) {
          failed = 'error';
          failureDetail = getErrorMessage(error);
        } else if (!data || data.length === 0) {
          failed = 'zero_rows';
        } else if (data[0]?.is_online === false) {
          void offlineRecovery?.evaluate({
            is_online: false,
            auto_offline_at: (data[0]?.auto_offline_at as string | null) ?? null,
          });
        }
      } catch (err) {
        failed = 'error';
        failureDetail = getErrorMessage(err);
      }

      if (!failed) {
        heartbeatFailCountRef.current = 0;
        logger.debug('[Heartbeat] Sent', { driver_id: profile.id });
        return;
      }

      heartbeatFailCountRef.current += 1;
      logger.warn('[Heartbeat] Failed', {
        driver_id: profile.id,
        reason: failed,
        error: failureDetail,
        consecutive_failures: heartbeatFailCountRef.current,
      });
      // Warn ONCE on crossing the threshold (=== not >=), so a sustained
      // outage doesn't re-toast every 2 min. The counter resets on the first
      // success. At 2 min per beat this fires ~6 min in — before the
      // auto-offline cron pulls them at 10.
      if (heartbeatFailCountRef.current === HEARTBEAT_WARN_AFTER) {
        Toast.show({
          type: 'error',
          text1: t('home.heartbeat_lost_title', { defaultValue: 'Perdimos conexión con el servidor' }),
          text2: t('home.heartbeat_lost_body', {
            defaultValue: 'Puede que dejes de recibir viajes. Revisa tu conexión.',
          }),
          visibilityTime: 6000,
        });
      }
    };
    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 120_000);
    return () => clearInterval(interval);
  }, [isOnline, profile?.id, offlineRecovery]);

  // BUG-249: Fetch today's earnings + ride count from rides table.
  // Previous query against ledger_entries used columns that don't exist
  // (entry_type, user_id) and silently returned empty results — always 0.
  // Re-runs every 60s + whenever a trip ends so the home reflects the
  // most recent completion without manual reload.
  //
  // BUG-249v2 → extracted to `havanaMidnightUtc()` in @tricigo/utils.
  // Previously this useEffect inlined ~25 lines computing "midnight Havana,
  // today" with manual offset arithmetic + Intl.DateTimeFormat parsing.
  // The helper has the same robustness (handles DST + device TZ drift) but
  // with formatToParts + a UTC-noon probe (more explicit), full DST tests
  // in `packages/utils/src/__tests__/date.test.ts`, and is reusable in the
  // client app + admin.
  // m3 B2: one gate per figure (utils/latestRead): only the newest read of a running effect writes.
  const todayGate = useRef(latestRead()).current;
  const yesterdayGate = useRef(latestRead()).current;
  useEffect(() => {
    const driverId = homeProfileId;
    if (!driverId) return;
    const fetchEarnings = async () => {
      const ticket = todayGate.begin();
      const since = lastRideSeq();
      const day = havanaMidnightUtc().toISOString();
      // Before the read, not with its answer: past midnight, a read that fails must not leave the day before as "Hoy".
      setEarningsDay(day);
      // TG-36: a read that failed keeps what this driver's day already says; with nothing read yet it
      // says so, and can be asked again. `since` -1: it never decides the last ride's figure.
      const notRead = () => {
        if (!todayGate.isCurrent(ticket)) return;
        setTodayEarnings((shown) => (shown && shown.driverId === driverId && shown.day === day
          ? shown
          : { driverId, day, amount: null, trips: null, since: -1, nets: {} }));
      };
      try {
        const supabase = getSupabaseClient();
        // The live rate is only the legacy fallback when a trip has no final snapshot.
        let commissionRate = 0.15;
        try {
          const val = await walletService.getConfigValue('commission_rate');
          const parsed = parseFloat(String(val ?? '').replace(/"/g, ''));
          if (!isNaN(parsed) && parsed > 0 && parsed < 1) commissionRate = parsed;
        } catch { /* keep 0.15 */ }
        const { data, error } = await supabase
          .from('rides')
          .select('id, status, final_fare_cup, estimated_fare_cup, tip_amount, discount_amount_cup, shared_ride_discount_cup, completed_at, ride_pricing_snapshots(snapshot_type, commission_amount)')
          .eq('driver_id', driverId)
          // A disputed trip was paid when it completed (the refund, if any,
          // comes out of platform_revenue): it stays in today's earnings.
          .in('status', [...PAID_TRIP_STATUSES])
          .gte('completed_at', day);
        if (!todayGate.isCurrent(ticket)) return;
        if (error) {
          console.warn('[home/earnings] query error', error.message);
          notRead();
          return;
        }
        // Match Ganancias: choose the final snapshot, then sum each trip net of
        // commission. The tips go to the driver whole, on top of the net fares.
        const paid = await driverService.withPromoSubsidy(data ?? []);
        if (!todayGate.isCurrent(ticket)) return;
        const rows = paid.map(({ ride_pricing_snapshots: snapshots, ...trip }) => ({
          ...trip,
          commission_amount: snapshots?.find((snapshot) => snapshot.snapshot_type === 'final')?.commission_amount ?? null,
        }));
        const { amount, trips, gross } = homeEarnings(rows, commissionRate);
        // m3 B3: each ride's figure as the server has it now, for the last ride's "+2.210 CUP".
        const nets: Record<string, number | null> = {};
        for (const row of rows) if (row.id) nets[row.id] = reliableRideNet(row);
        if (__DEV__) console.log('[home/earnings] fetched', {
          driver_id: driverId,
          since_utc: day,
          trips,
          gross,
          amount,
        });
        setTodayEarnings({ driverId, day, amount, trips, since, nets });
      } catch (err) {
        console.warn('[home/earnings] exception', String(err));
        notRead();
      }
    };
    fetchEarnings();
    // Refresh every 60s; cheap and keeps the badge fresh.
    const interval = setInterval(fetchEarnings, 60_000);
    return () => { clearInterval(interval); todayGate.end(); };
  }, [homeProfileId, activeTrip?.id, todayGate, earningsAttempt]);

  // V2 — Fetch yesterday's earnings (Havana wall-clock day) so the
  // HomeBottomSheet can show "Ayer ganaste $X · N viajes" + the
  // "+18% vs ayer" comparison badge. Cached once per driver+day; we
  // re-fetch when profile or app comes back to foreground so the day
  // boundary re-computes after midnight.
  useEffect(() => {
    const driverId = homeProfileId;
    if (!driverId) return;
    const fetchYesterday = async () => {
      const ticket = yesterdayGate.begin();
      const day = havanaMidnightUtc().toISOString();
      try {
        const supabase = getSupabaseClient();
        // Same snapshot commission and legacy fallback as today's earnings.
        let commissionRate = 0.15;
        try {
          const val = await walletService.getConfigValue('commission_rate');
          const parsed = parseFloat(String(val ?? '').replace(/"/g, ''));
          if (!isNaN(parsed) && parsed > 0 && parsed < 1) commissionRate = parsed;
        } catch { /* keep 0.15 */ }
        const havanaOffsetHrs = (() => {
          const fmt = new Intl.DateTimeFormat('en-US', {
            timeZone: cubaTimeZone(),
            timeZoneName: 'shortOffset',
          });
          const parts = fmt.formatToParts(new Date());
          const tzn = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT-5';
          const m = tzn.match(/GMT([+-]?\d+)/);
          return m && m[1] ? parseInt(m[1], 10) : -5;
        })();
        const nowUtcMs = Date.now();
        const havanaNowMs = nowUtcMs + havanaOffsetHrs * 3600_000;
        const havanaTodayMidnightWall = new Date(havanaNowMs);
        havanaTodayMidnightWall.setUTCHours(0, 0, 0, 0);
        const havanaYesterdayMidnightWall = new Date(havanaTodayMidnightWall.getTime() - 86_400_000);
        const yesterdayStartUtc = new Date(
          havanaYesterdayMidnightWall.getTime() - havanaOffsetHrs * 3600_000,
        );
        const todayStartUtc = new Date(
          havanaTodayMidnightWall.getTime() - havanaOffsetHrs * 3600_000,
        );
        const { data, error } = await supabase
          .from('rides')
          .select('id, final_fare_cup, estimated_fare_cup, tip_amount, discount_amount_cup, shared_ride_discount_cup, completed_at, ride_pricing_snapshots(snapshot_type, commission_amount)')
          .eq('driver_id', driverId)
          .in('status', [...PAID_TRIP_STATUSES])
          .gte('completed_at', yesterdayStartUtc.toISOString())
          .lt('completed_at', todayStartUtc.toISOString());
        if (!yesterdayGate.isCurrent(ticket)) return;
        if (error) {
          console.warn('[home/earnings/yesterday] query error', error.message);
          return;
        }
        const paid = await driverService.withPromoSubsidy(data ?? []);
        if (!yesterdayGate.isCurrent(ticket)) return;
        const { amount, trips } = homeEarnings(
          paid.map(({ ride_pricing_snapshots: snapshots, ...trip }) => ({
            ...trip,
            commission_amount: snapshots?.find((snapshot) => snapshot.snapshot_type === 'final')?.commission_amount ?? null,
          })),
          commissionRate,
        );
        setYesterdayEarnings({ driverId, day, amount, trips });
      } catch (err) {
        console.warn('[home/earnings/yesterday] exception', String(err));
      }
    };
    fetchYesterday();
    // Re-check every 30 min — the day boundary only matters around
    // midnight; this is mostly to handle the app being left open
    // overnight.
    const interval = setInterval(fetchYesterday, 30 * 60_000);
    return () => { clearInterval(interval); yesterdayGate.end(); };
    // earningsDay: at midnight "yesterday" is another day, read at once and not within the half hour.
  }, [homeProfileId, yesterdayGate, earningsDay]);

  // DT-2: Crossfade animation when activeTrip changes
  useEffect(() => {
    const hasTrip = !!activeTrip;
    if (hasTrip !== prevHadTrip.current) {
      prevHadTrip.current = hasTrip;
      Animated.timing(tripFadeAnim, { toValue: 0, duration: 150, useNativeDriver: true }).start(() => {
        Animated.timing(tripFadeAnim, { toValue: 1, duration: 250, useNativeDriver: true }).start();
      });
    }
  }, [activeTrip, tripFadeAnim]);

  // V2: search pulse, ignition portal rings (3) and radar sweep effects
  // were removed together with the corresponding visuals in HomeBottomSheet.
  // The motion vocabulary is now closed by `midnightEmber.motion` and these
  // patterns are explicitly out-of-system (theatrical, anti-Linear).

  // ── HomeBottomSheet: CTA press spring ──
  const onCtaPressIn = useCallback(() => {
    Animated.spring(ctaScaleAnim, { toValue: 0.95, useNativeDriver: true, tension: 300, friction: 10 }).start();
  }, []);
  const onCtaPressOut = useCallback(() => {
    Animated.spring(ctaScaleAnim, { toValue: 1, useNativeDriver: true, tension: 300, friction: 10 }).start();
  }, []);

  // DE-1.2: Auto-launch preferred navigation when ride is accepted
  useEffect(() => {
    if (!activeTrip || activeTrip.status !== 'accepted') return;
    const target = activeTrip.pickup_location;
    if (!target) return;
    if (preferredNav === 'external') {
      openNavigation(target.latitude, target.longitude);
    }
  }, [activeTrip?.id, activeTrip?.status]);

  // Check financial eligibility.
  //
  // The 60s poll below only runs while ONLINE — and an ineligible driver can
  // never GET online, because `isIneligible` is exactly what disables the
  // CONECTARSE button. So for the one driver who needs this to refresh, it
  // never did: they read "recarga tus créditos", went to the Wallet tab,
  // recharged, came back, and the button was still grey. Tab screens stay
  // mounted, so neither dep changes and the effect does not re-run — only a
  // full app restart cleared it, while `check_driver_eligibility` had already
  // flipped them back to eligible server-side the moment the balance cleared.
  //
  // Refetching on focus closes it, same as `refetchOwnVehicleType` above.
  const refetchEligibility = useCallback(() => {
    if (!profile?.id) return;
    driverService.getEligibilityStatus(profile.id).then((status) => {
      setIsIneligible(!status.is_eligible);
    }).catch((err) => console.warn('[Driver] Failed to check eligibility:', err));
  }, [profile?.id]);

  useEffect(() => {
    refetchEligibility();
    if (!isOnline) return;
    const interval = setInterval(refetchEligibility, 60000);
    return () => clearInterval(interval);
  }, [refetchEligibility, isOnline]);

  // Coming back from the Wallet tab after recharging is the whole point.
  useRefreshOnFocus(refetchEligibility);

  // ── The day's numbers and the sheet's height (TG-110) ──
  const lastRide = useLastRideStore((st) => st.last);
  // A closed trip took its commission out of the balance: read it again.
  // m2 B1: only the account the session is on (homeUserId / homeProfileId, above).
  const credit = useHomeCredit(homeUserId, isOnline, homeCreditRefreshKey(activeTrip, lastRide?.rideId));
  // m3 B3: reconciled with the day's read (a tip left after the close), by ride id and owner.
  const lastRideEarning = homeLastRideNet(lastRide, homeProfileId, todayRead);
  // m3 round 2 B4: the window as it is now (not as it was when this module loaded), and the home's
  // container until onLayout reports it: the window less the tab bar with the bottom safe area.
  const { height: SCREEN_HEIGHT } = useWindowDimensions();
  const [containerH, setContainerH] = useState(0);
  const homeContainerH = containerH || Math.max(0, SCREEN_HEIGHT - homeTabBarHeight(insets.bottom));
  const [homeSheetH, setHomeSheetH] = useState(0);
  const [homeSheetLowestH, setHomeSheetLowestH] = useState(0);
  const sheetTopInset = tripSheetTopInset(insets.top);

  useNotificationUnreadCount(user?.id, notifCenterEnabled);

  // Init: check for active trip on mount
  useDriverRideInit();

  // Subscribe to incoming requests when online
  useIncomingRequests(isOnline && !activeTrip);

  // Floating bubble over other apps while online + backgrounded (Android,
  // requires the "Display over other apps" grant). Stays during an active
  // trip too — the driver still wants a one-tap way back into the app.
  useOverlayBubble(isOnline);

  // GPS tracking when online.
  //
  // A finished trip is deliberately NOT an active ride here. The store KEEPS
  // the completed trip so TripCompleteView can render the earnings, so
  // `activeTrip.id` outlives the ride — and passing it on had two costs:
  // useDriverLocation's AppState reconcile re-bound the background task to a
  // ride that was over (resuming location uploads against it), and the
  // tracking effect never re-ran, so nothing brought the foreground service
  // back after the trip handlers unbound it. Nulling it here restarts the
  // service at the 'online' cadence the moment the trip ends.
  const trackedRideId =
    activeTrip && activeTrip.status !== 'completed' && activeTrip.status !== 'canceled'
      ? activeTrip.id
      : null;
  // TG-77: positionMissing says when the server has no position for this
  // shift (dispatch cannot offer this driver anything); the sheet shows it.
  const { positionMissing, retryPosition } = useDriverLocationTracking(
    profile?.id ?? null,
    isOnline,
    trackedRideId,
  );

  // Selfie verification check
  const { needsCheck, isProcessing, loading: selfieLoading, submitSelfie, check: selfieCheck } = useSelfieCheck();

  // Notification permission — with it off, NO ride offer can reach this driver.
  // Drives the top banner; re-checks on foreground so it clears itself when the
  // driver comes back from system Settings.
  const notificationsBlocked = useNotificationsBlocked();

  const { acceptRide } = useDriverRideActions();

  // Driver's current GPS location
  const driverLat = useLocationStore((s) => s.latitude);
  const driverLng = useLocationStore((s) => s.longitude);
  // BUG-258: heading consumed by RideMapView idle render to rotate the
  // own-vehicle marker (so the driver sees their own car turning while
  // moving even when not in an active trip).
  const idleHeading = useLocationStore((s) => s.heading);

  const driverLocation = useMemo(
    () => (driverLat && driverLng ? { latitude: driverLat, longitude: driverLng } : null),
    [driverLat, driverLng],
  );

  // Auto-fly the camera to the first GPS fix. The <Camera /> defaultSettings
  // only applies on mount — if the map renders before location is available
  // (fallback demo/Havana center) and driverLocation later transitions from
  // null → coords, we need to explicitly move the camera.
  const hasFlownToInitialFixRef = useRef(false);
  useEffect(() => {
    if (!hasFlownToInitialFixRef.current && driverLocation) {
      hasFlownToInitialFixRef.current = true;
      mapRef.current?.flyTo(driverLocation.latitude, driverLocation.longitude, 15);
    }
  }, [driverLocation]);

  // Center for hotspot/peer lookups (stable reference so polling doesn't
  // thrash every render). Only updates when crossing ~300m.
  const mapCenter = useMemo(
    () => (driverLat && driverLng ? { lat: driverLat, lng: driverLng } : null),
    // Snap to ~300m grid (0.003°) to avoid re-polling on tiny GPS deltas.
    [
      driverLat ? Math.round(driverLat * 333) : null,
      driverLng ? Math.round(driverLng * 333) : null,
    ],
  );

  // Demand hotspots (replaces legacy demand heatmap).
  const demandHotspots = useDemandHotspots({
    center: mapCenter,
    enabled: isOnline,
  });

  // N5 — popular pickup/dropoff clusters (90-day historical aggregate).
  // Toggle gated; off by default to avoid overloading the map for
  // drivers who don't ask for it.
  //
  // The FETCH is deliberately NOT gated by the toggle — it doubles as a
  // probe telling us whether the layer has anything to paint. The
  // `popular_locations` matview is empty whenever there isn't enough ride
  // history to cluster (it needs 3+ completed rides within ~100 m of each
  // other), so the toggle used to be a switch that produced nothing on
  // screen. Now the button only renders when the probe returns clusters,
  // and it comes back on its own the moment the aggregate has data again.
  const [popularLocationsEnabled, setPopularLocationsEnabled] = useState(false);
  const popularLocations = usePopularLocations({
    center: mapCenter,
    enabled: isOnline,
  });
  const hasPopularLocations = popularLocations.length > 0;
  // What actually reaches the map and the smart-suggestion ranking stays
  // toggle-gated, so probing in the background changes nothing the driver
  // sees until they turn the layer on.
  const visiblePopularLocations = useMemo(
    () => (popularLocationsEnabled ? popularLocations : []),
    [popularLocationsEnabled, popularLocations],
  );

  // Phase 3 V4 — simple map mode. When enabled, suppresses the noisier
  // visual layers (surge polygons, demand-hotspot pulses, peer drivers,
  // top-of-screen alta-demanda/surge banners) so the map reduces to the
  // driver's own marker + active-trip context. Persisted in AsyncStorage
  // so it survives app reload — drivers who prefer the calm view get it
  // by default after the first toggle.
  const [simpleMapMode, setSimpleMapMode] = useState(false);
  // Crowdsourcing — "Sugerir lugar" sheet visibility + the coords the
  // driver was at when they tapped the button. We snapshot the location
  // so they can move the marker around during the form without losing it.
  const [submitPoiOpen, setSubmitPoiOpen] = useState(false);
  const [submitPoiCoords, setSubmitPoiCoords] = useState<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    AsyncStorage.getItem('driver_simple_map_mode').then((val) => {
      if (val === '1') setSimpleMapMode(true);
    }).catch(() => {});
  }, []);
  const toggleSimpleMapMode = useCallback(() => {
    setSimpleMapMode((prev) => {
      const next = !prev;
      AsyncStorage.setItem('driver_simple_map_mode', next ? '1' : '0').catch(() => {});
      trackValidationEvent('driver_map_density_toggled', { simple_mode: next });
      return next;
    });
  }, []);

  // ── Drivers WhatsApp group ────────────────────────────────────
  // The admin sets `driver_whatsapp_group_url` in platform_config; when it
  // holds a valid https link the home shows a one-tap invite banner.
  // Dismissal is SESSION-ONLY on purpose (in-memory, NOT persisted): the
  // driver can hide it for now, but it returns on the next app launch — a
  // gentle recurring nudge rather than a one-time offer. (A permanent,
  // non-dismissible entry lives in the profile menu for those who hid it.)
  // Tolerant: an absent/empty key or an RPC error leaves the banner hidden.
  const [whatsappGroupUrl, setWhatsappGroupUrl] = useState<string | null>(null);
  const [whatsappBannerDismissed, setWhatsappBannerDismissed] = useState(false);
  // The phone stopped the app and the system took the driver offline: say so
  // under "Conectarme" (lib/systemDropNotice). Closing it lasts until the next drop.
  const [dismissedDropAt, setDismissedDropAt] = useState<string | null>(null);
  const systemDrop = useSystemDropNotice(profile, isOnline, dismissedDropAt);
  // 00726 (TG-64): no offers until this time after cancelling a ride.
  const offerPausedUntil = useOfferPause();
  useEffect(() => {
    let cancelled = false;
    walletService.getConfigValue('driver_whatsapp_group_url')
      .then((raw) => {
        if (cancelled) return;
        const url = String(raw ?? '').replace(/^"+|"+$/g, '').trim();
        setWhatsappGroupUrl(url.startsWith('https://') ? url : null);
      })
      .catch(() => { /* key absent / RPC error → banner stays hidden */ });
    return () => { cancelled = true; };
  }, []);
  const dismissWhatsappBanner = useCallback(() => {
    // Deliberately not persisted — the banner comes back on the next launch.
    setWhatsappBannerDismissed(true);
  }, []);
  const openWhatsappGroup = useCallback(() => {
    if (!whatsappGroupUrl) return;
    Linking.openURL(whatsappGroupUrl).catch(() => {});
  }, [whatsappGroupUrl]);

  // ── "Confirma tu correo" ─────────────────────────────────────
  // Since 00635 no receipt, status mail or contract reaches an address the
  // driver never proved. "Ahora no" hides the banner for 7 days (stored per
  // account); Profile keeps a row that cannot be dismissed.
  const emailConfirm = useEmailConfirmation(user?.id);
  const emailDismissKey = user?.id ? `email_notice_dismissed_at:${user.id}` : null;
  const [emailDismissedAt, setEmailDismissedAt] = useState<number | null>(null);
  useEffect(() => {
    setEmailDismissedAt(null);
    if (!emailDismissKey) return;
    let cancelled = false;
    AsyncStorage.getItem(emailDismissKey)
      .then((raw) => {
        if (!cancelled && raw) setEmailDismissedAt(Number(raw));
      })
      .catch(() => { /* unreadable → the banner just shows */ });
    return () => { cancelled = true; };
  }, [emailDismissKey]);
  const dismissEmailNotice = useCallback(() => {
    const now = Date.now();
    setEmailDismissedAt(now);
    if (emailDismissKey) AsyncStorage.setItem(emailDismissKey, String(now)).catch(() => {});
  }, [emailDismissKey]);
  const resendEmail = emailConfirm.resend;
  const resendEmailLink = useCallback(async () => {
    const result = await resendEmail();
    if (result.status === 'sent') {
      triggerHaptic('success');
    } else if (result.status === 'failed') {
      Toast.show({ type: 'error', text1: t(result.errorKey, { ns: 'common' }) });
    }
  }, [resendEmail, t]);
  const emailStatus = emailConfirm.status;
  const emailNotice =
    emailStatus?.email && emailNoticeVisible(emailStatus.status, emailDismissedAt, Date.now())
      ? { email: emailStatus.email, linkSent: emailConfirm.linkSent, resending: emailConfirm.resending }
      : null;

  // Pre-launch QA: synthetic moving vehicles to preview marker rendering.
  // Gated to dev/demo builds — never shown to real drivers in production.
  const vehiclePreviewAvailable =
    __DEV__ || process.env.EXPO_PUBLIC_DEMO_MODE === 'true';
  // m3 round 2 B4: the right column fits in the room above the sheet's lowest snap; what does not
  // fit is not drawn, least important first (utils/homeSheet homeMapControlsLayout).
  const mapControls = homeMapControlsLayout({
    safeTop: insets.top,
    sheetTop: homeSheetLowestH > 0 ? homeContainerH - homeSheetLowestH : 0,
    shown: {
      popular: isOnline && hasPopularLocations,
      simple: isOnline,
      suggest: isOnline && !!driverLocation,
      preview: vehiclePreviewAvailable,
    },
  });
  const homeMap = homeMapInsets({
    windowH: SCREEN_HEIGHT,
    containerH: homeContainerH,
    topInset: sheetTopInset,
    sheetH: homeSheetH,
    // m2 B6: the round buttons of the right column, so the recenter button never sits on them.
    columnBottom: mapControls.bottom,
  });
  const [vehiclePreview, setVehiclePreview] = useState(false);
  useEffect(() => {
    if (!vehiclePreviewAvailable) return;
    AsyncStorage.getItem('driver_vehicle_preview').then((val) => {
      if (val === '1') setVehiclePreview(true);
    }).catch(() => {});
  }, [vehiclePreviewAvailable]);
  const toggleVehiclePreview = useCallback(() => {
    setVehiclePreview((prev) => {
      const next = !prev;
      AsyncStorage.setItem('driver_vehicle_preview', next ? '1' : '0').catch(() => {});
      return next;
    });
  }, []);
  const previewVehicles = useTestVehicles(mapCenter, vehiclePreview);

  // Peer online drivers (top-down markers on the map).
  const nearbyDrivers = useNearbyDrivers({
    center: mapCenter,
    enabled: isOnline && !activeTrip,
    myDriverProfileId: profile?.id ?? null,
  });

  // DE-2.3: Track idle time and find nearest hot zone
  useEffect(() => {
    if (!isOnline || activeTrip || incomingRequests.length > 0 || isOnBreak) {
      setIdleSince(null);
      setIdleMinutes(0);
      setNearestHotZone(null);
      navCancelledRef.current = false;
      return;
    }
    if (!idleSince) setIdleSince(Date.now());
    const interval = setInterval(() => {
      if (idleSince) {
        const mins = Math.floor((Date.now() - idleSince) / 60000);
        setIdleMinutes(mins);
        if (mins >= 10 && demandHotspots.length > 0 && driverLat && driverLng) {
          const hotZones = demandHotspots
            .filter((p) => p.intensity > 0.7)
            .map((p) => ({
              lat: p.lat,
              lng: p.lng,
              distance: Math.round(haversineDistance(
                { latitude: driverLat, longitude: driverLng },
                { latitude: p.lat, longitude: p.lng },
              ) / 100) / 10,
            }))
            .sort((a, b) => a.distance - b.distance);
          if (hotZones.length > 0 && hotZones[0]) setNearestHotZone(hotZones[0]);
        }
      }
    }, 60000);
    return () => clearInterval(interval);
  }, [isOnline, activeTrip, incomingRequests.length, isOnBreak, idleSince, demandHotspots, driverLat, driverLng]);

  // OMEGA: Trigger auto-nav countdown when idle >= 10 min
  useEffect(() => {
    if (idleMinutes >= 10 && nearestHotZone && navCountdown === null && !navCancelledRef.current) {
      setNavCountdown(AUTO_NAV_SECONDS);
    }
  }, [idleMinutes, nearestHotZone]);

  // OMEGA: Auto-nav countdown timer. TG-110 B6: it only counts while the driver can press
  // "Quedarme aquí": its notice is the one the sheet shows (the sheet then pins it in its footer,
  // in view at every height and on any screen), the home tab is focused (tabs stay mounted) and the
  // app is in the foreground. Otherwise it goes back to the full countdown and never opens the
  // navigation app.
  const [shownNotice, setShownNotice] = useState<HomeNoticeKey | null>(null);
  const [homeFocused, setHomeFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setHomeFocused(true);
      return () => setHomeFocused(false);
    }, []),
  );
  const [appActive, setAppActive] = useState(() => AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => sub.remove();
  }, []);
  // m2 round 1, B4: a surface over the whole home hides "Quedarme aquí" while the notice, the focus
  // and the app state stay as they were: the suggest-a-place form and the location-permission
  // sheet (both Modals) and an incoming ride's card over the map. While any is up, nothing counts.
  // m3 B5: one shared state of the modal surfaces over the home (stores/homeCover): the home's own
  // form and permission sheet, and the sheets the tab layout mounts over it (update, notifications,
  // marketing consent). An incoming ride's card is not a modal; it still stops the countdown.
  useCoverHome('suggest-place', submitPoiOpen);
  useCoverHome('location-permission', showLocationSheet);
  const modalOverHome = useHomeCovered();
  const homeCovered = modalOverHome || incomingRequests.length > 0;
  const autoNavShown = shownNotice === 'autoNav' && homeFocused && appActive && !homeCovered;
  useEffect(() => {
    if (navCountdown === null) return;
    if (!autoNavShown) {
      const { next } = autoNavStep(navCountdown, false);
      if (next !== navCountdown) setNavCountdown(next);
      return;
    }
    const timer = setTimeout(() => {
      if (navCancelledRef.current) { setNavCountdown(null); return; }
      const step = autoNavStep(navCountdown, true);
      if (step.fire && nearestHotZone) {
        trackValidationEvent('driver_auto_nav_triggered', { zone_distance: nearestHotZone.distance, idle_minutes: idleMinutes });
        openNavigation(nearestHotZone.lat, nearestHotZone.lng);
        setIdleSince(Date.now());
      }
      setNavCountdown(step.next);
    }, 1000);
    return () => clearTimeout(timer);
  }, [navCountdown, autoNavShown]);

  const cancelAutoNav = useCallback(() => {
    trackValidationEvent('driver_auto_nav_cancelled', { zone_distance: nearestHotZone?.distance, idle_minutes: idleMinutes });
    setNavCountdown(null);
    navCancelledRef.current = true;
  }, [nearestHotZone?.distance, idleMinutes]);

  // V2 — `estimatedWaitMinutes` was removed: the new HomeBottomSheet
  // replaces the passive "~5 min wait" line with an actionable
  // suggestion card (see `nearestHotspot` below).

  // Phase 2 N1 — Smart route suggestion for HomeBottomSheet. Composes the
  // live demand signals (live hotspots + popular pickup clusters) into a
  // single ranked target. Replaces the prior hotspots-only useMemo; the
  // `popular` source falls through into the bottom-sheet card so the driver
  // gets richer context ("Hotspot a 3 km · 6 viajes activos"). Returns null
  // when no candidate scores within range.
  const nearestHotspot = useSmartSuggestion({
    driverLocation,
    hotspots: demandHotspots,
    popularLocations: visiblePopularLocations,
  });

  // OMEGA: Online time tracking for earnings per hour.
  // N6 DB-backed (00261): prefer the DB session timestamp from
  // `get_active_work_session` so the fatigue counter is cross-device.
  // AsyncStorage `driver_online_since` stays as the fallback when the
  // RPC is missing (00261 not applied) or the open session predates
  // the migration. Order on online toggle:
  //   1. Try DB → use started_at if present
  //   2. Fallback: AsyncStorage cached value
  //   3. Last resort: Date.now() (just-now session start)
  useEffect(() => {
    if (isOnline && !onlineSince) {
      let cancelled = false;
      const resolve = async () => {
        // 1. DB-first
        if (profile?.id) {
          try {
            const session = await driverService.getActiveWorkSession(profile.id);
            if (!cancelled && session?.started_at) {
              const dbMs = new Date(session.started_at).getTime();
              if (!isNaN(dbMs) && dbMs > 0) {
                setOnlineSince(dbMs);
                AsyncStorage.setItem('driver_online_since', String(dbMs)).catch(() => {});
                return;
              }
            }
          } catch {
            /* swallow — fall through to AsyncStorage */
          }
        }
        // 2. AsyncStorage fallback
        try {
          const val = await AsyncStorage.getItem('driver_online_since');
          if (cancelled) return;
          if (val) {
            const parsed = parseInt(val, 10);
            if (!isNaN(parsed) && parsed > 0) {
              setOnlineSince(parsed);
              return;
            }
          }
        } catch {
          /* fall through */
        }
        // 3. Just-now
        if (!cancelled) setOnlineSince(Date.now());
      };
      resolve();
      return () => {
        cancelled = true;
      };
    } else if (isOnline && onlineSince) {
      AsyncStorage.setItem('driver_online_since', String(onlineSince)).catch(() => {});
    } else if (!isOnline) {
      setOnlineSince(null);
      AsyncStorage.removeItem('driver_online_since').catch(() => {});
    }
  }, [isOnline, profile?.id]);

  // Phase 2 N6 — anti-fatigue. `sessionHours` is state-backed so the
  // banner threshold transitions (none → soft at 6h, soft → firm at 10h)
  // re-render the screen even though `onlineSince` itself doesn't change
  // mid-session. Re-evaluated every minute, cleared when offline.
  const [sessionHours, setSessionHours] = useState(0);
  useEffect(() => {
    if (!onlineSince || !isOnline) {
      setSessionHours(0);
      return;
    }
    const update = () => {
      setSessionHours(Math.max((Date.now() - onlineSince) / 3600000, 0));
    };
    update();
    const interval = setInterval(update, 60_000);
    return () => clearInterval(interval);
  }, [onlineSince, isOnline]);

  const fatigueLevel: 'none' | 'soft' | 'firm' =
    sessionHours >= 10 ? 'firm' : sessionHours >= 6 ? 'soft' : 'none';

  // Track first-show transitions per session so we can measure both
  // surfacing and follow-through (the break action wires straight to
  // `handleToggleBreak`, which already fires `driver_break_started`).
  const prevFatigueLevelRef = useRef<'none' | 'soft' | 'firm'>('none');
  useEffect(() => {
    if (fatigueLevel !== 'none' && fatigueLevel !== prevFatigueLevelRef.current) {
      trackValidationEvent('driver_fatigue_warning_shown', {
        level: fatigueLevel,
        session_hours: Math.round(sessionHours * 10) / 10,
      });
    }
    prevFatigueLevelRef.current = fatigueLevel;
  }, [fatigueLevel, sessionHours]);

  // ── Handlers ──────────────────────────────────────────────────────────────────
  const handleToggleOnline = useCallback(async () => {
    if (useDriverStore.getState().shiftChangeInFlight) return;
    if (!profile) {
      Toast.show({ type: 'error', text1: t('common.error'), text2: t('common.status_change_failed', { defaultValue: 'No se pudo cambiar el estado' }) });
      logger.warn('[Toggle] No driver profile loaded');
      return;
    }
    if (isOnline && activeTrip) {
      Toast.show({ type: 'error', text1: t('driver.cannot_offline_active_ride', { defaultValue: 'No puedes desconectarte durante un viaje activo' }) });
      return;
    }
    if (!isOnline && !getDriverOnlineStatus()) return;
    setToggling(true);
    // The system-offline recovery may be reconnecting right now (the app keeps
    // showing "En línea" through a system drop). Keep it out while this runs,
    // and let a reconnect already writing finish first, so the driver's write
    // is always the last one.
    setShiftChangeInFlight(true);
    try {
      if (!isOnline && Platform.OS !== 'web') {
        // On native, request location permission before going online
        let { status } = await Location.getForegroundPermissionsAsync();
        if (status !== 'granted') {
          // Permission not granted yet — request it
          const res = await Location.requestForegroundPermissionsAsync();
          status = res.status;
        }
        if (status !== 'granted') {
          // A toast was a dead end here: Android never re-prompts after a
          // denial, so the driver could tap this button forever and nothing
          // would happen. Eight approved drivers had never been online once
          // for exactly this reason (prod, 2026-07-31). The sheet explains the
          // cost and deep-links to Settings, then resumes this toggle when the
          // permission comes back.
          setShowLocationSheet(true);
          logger.warn('[GPS] Permission denied, blocking online');
          return;
        }
      }
      await offlineRecovery?.idle();
      const newStatus = !isOnline;
      // Don't write a fallback location on toggle — the real GPS from
      // watchPositionAsync (in useDriverLocationTracking) is the single
      // source of truth for current_location. Writing a fallback here
      // would persist stale/wrong coords if GPS permission is denied or
      // the first fix is slow, making the driver discoverable at a
      // location they aren't actually at.
      await setDriverAvailability(profile.id, newStatus);
      setOnline(newStatus);
      trackEvent(newStatus ? 'driver_went_online' : 'driver_went_offline');
      // UX: positive confirmation closes the loop after the toggle. Without
      // this, the toggle button state is the only feedback — drivers on a
      // flaky connection frequently tap twice because they aren't sure the
      // server received the change. Haptic + toast reassures them.
      triggerHaptic(newStatus ? 'success' : 'light');
      Toast.show({
        type: 'success',
        text1: newStatus
          ? t('driver.now_online_title', { defaultValue: 'Estás en línea' })
          : t('driver.now_offline_title', { defaultValue: 'Estás desconectado' }),
        text2: newStatus
          ? t('driver.now_online_sub', { defaultValue: 'Recibirás ofertas de viaje cerca de ti.' })
          : t('driver.now_offline_sub', { defaultValue: 'No recibirás nuevas ofertas hasta que te conectes.' }),
        visibilityTime: 2200,
      });
      // Overlay-permission pitch (Android): with "Mostrar sobre otras apps"
      // granted, the app launches itself when an offer arrives while the
      // driver is in another app, and shows the floating bubble in the
      // background. Xiaomi-family phones also need their own pop-up
      // permission. maybePromptOverlay asks at most every 3 days per step and
      // never blocks going online; the settings screen keeps both entries.
      if (newStatus && Platform.OS === 'android' && isDriverOverlayAvailable && user?.id) {
        void maybePromptOverlay(user.id);
      }
    } catch (err) {
      const rawMsg = getErrorMessage(err);
      logger.error('[Toggle] Failed to set online status', { error: rawMsg });
      // 00491: friendly message when the driver has no registered vehicle
      // (service pre-check + DB trigger). Otherwise show the raw error.
      // 00745: an approved driver without a chosen vehicle (he deleted it, or
      // it went back to review) chooses another one in "Mis vehículos".
      const friendly = /driver_has_no_active_vehicle/.test(rawMsg)
        ? t('vehicles.online_needs_choice', {
            defaultValue: 'Elige en «Mis vehículos» el vehículo con el que trabajas.',
          })
        : /session_expired/.test(rawMsg)
          // The app has no auth session in memory (the write would leave as
          // anon). Restarting the app re-reads the keystore; only if that fails
          // too is a fresh login needed.
          ? t('common.session_unavailable', {
              defaultValue: 'Tu sesión no está disponible. Cierra la app por completo y vuelve a abrirla.',
            })
          : rawMsg;
      Toast.show({
        type: 'error',
        text1: t('common.status_change_failed'),
        text2: friendly,
        visibilityTime: 5000,
      });
      triggerHaptic('error');
    } finally {
      setShiftChangeInFlight(false);
      setToggling(false);
    }
  }, [profile, isOnline, setOnline, setShiftChangeInFlight, activeTrip, t, offlineRecovery, user?.id]);

  const handleToggleBreak = useCallback(async () => {
    if (!profile || togglingBreak) return;
    if (activeTrip && activeTrip.status !== 'completed' && activeTrip.status !== 'canceled') {
      Toast.show({ type: 'error', text1: t('driver.cannot_break_active_ride', { defaultValue: 'No puedes descansar durante un viaje activo' }) });
      return;
    }
    setTogglingBreak(true);
    try {
      const newBreakStatus = !isOnBreak;
      await driverService.setBreakStatus(profile.id, newBreakStatus);
      setIsOnBreak(newBreakStatus);
      trackEvent(newBreakStatus ? 'driver_break_started' : 'driver_break_ended');
    } catch (err) {
      logger.error('[Toggle] Failed to set break status', { error: getErrorMessage(err) });
      Toast.show({
        type: 'error',
        text1: t('common.status_change_failed'),
        text2: getErrorMessage(err),
        visibilityTime: 5000,
      });
    } finally {
      setTogglingBreak(false);
    }
  }, [profile, isOnBreak, togglingBreak, activeTrip]);

  const handleAccept = useCallback((rideId: string) => acceptRide(rideId), [acceptRide]);
  // Explicit refusal: remember it, so the 30s poll cannot hand the same
  // offer straight back with a fresh notification. Then tell the server
  // (TG-41): the offer stops being pending and the next dispatch round can
  // start at once instead of when the offer expires. Never awaited. The
  // card passes the expiry of the offer it rendered, which binds the refusal
  // to the offer the driver saw (never read back from the store: see
  // rejectOffer.ts).
  const handleReject = useCallback(
    (rideId: string, seenExpiresAt: string | null) =>
      rejectOfferInBackground(rideId, seenExpiresAt, {
        dismiss: dismissRequest,
        reject: (id, seen) => rideOfferService.reject(id, seen),
        onError: (id, err) => logger.warn('[Offer] refusal did not reach the server', { rideId: id, error: getErrorMessage(err) }),
      }),
    [dismissRequest],
  );
  // Silent expiry (countdown hit 0, driver never touched the card): drop it
  // locally only, WITHOUT remembering it — otherwise a distracted driver's
  // un-acted offer would be suppressed for the session and the server
  // re-offer/re-arm (migs 00524-00526) could never re-ring them.
  const handleExpire = useCallback((rideId: string) => removeRequest(rideId), [removeRequest]);

  // Navigation mode (Uber-driver style): heading-up rotation, 3D tilt,
  // zoom-out lock, auto-center on driver. Re-engages every time a new
  // active trip starts. User pan/zoom flips it OFF temporarily; after
  // 8s of no further interaction it auto-resumes (so the driver doesn't
  // get stuck with a static map if they accidentally bump the screen).
  // The floating recenter button forces immediate re-engage.
  const [followMode, setFollowMode] = useState<boolean>(true);
  // BUG-291 v2: auto-resume timer reference. Without this, a single
  // false-positive map-interaction event (e.g. a programmatic Mapbox
  // animation that's mis-tagged as a user gesture) would freeze the
  // follow camera for the entire ride.
  const followResumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    // Engage navigation mode whenever a fresh activeTrip arrives
    // (accept, status transitions). Disengage when no active trip.
    setFollowMode(!!activeTrip);
    // New ride starts clean — kill any pending resume timer from a
    // previous ride.
    if (followResumeTimerRef.current) {
      clearTimeout(followResumeTimerRef.current);
      followResumeTimerRef.current = null;
    }
  }, [activeTrip?.id]);

  // Cleanup the resume timer on unmount.
  useEffect(() => {
    return () => {
      if (followResumeTimerRef.current) {
        clearTimeout(followResumeTimerRef.current);
        followResumeTimerRef.current = null;
      }
    };
  }, []);

  const handleUserMapInteraction = useCallback(() => {
    setFollowMode(false);
    if (followResumeTimerRef.current) clearTimeout(followResumeTimerRef.current);
    // Only auto-resume during an active trip — idle online sessions
    // expect manual follow toggle.
    followResumeTimerRef.current = setTimeout(() => {
      const stillInTrip = !!useDriverRideStore.getState().activeTrip;
      if (stillInTrip) setFollowMode(true);
    }, 8000);
  }, []);

  const handleRecenter = useCallback(() => {
    if (followResumeTimerRef.current) {
      clearTimeout(followResumeTimerRef.current);
      followResumeTimerRef.current = null;
    }
    if (driverLocation) {
      mapRef.current?.flyTo(driverLocation.latitude, driverLocation.longitude, 15);
    }
    // Re-engage navigation mode so the camera follows + rotates again.
    setFollowMode(true);
  }, [driverLocation]);

  const renderRequest = useCallback(
    ({ item }: { item: Ride }) => (
      <IncomingRideCard
        ride={item}
        onAccept={handleAccept}
        onReject={handleReject}
        onExpire={handleExpire}
        driverCustomRateCup={profile?.custom_per_km_rate_cup ?? null}
        serviceConfig={serviceConfigs[item.service_type] ?? null}
      />
    ),
    [handleAccept, handleReject, handleExpire, profile?.custom_per_km_rate_cup, serviceConfigs],
  );

  // ── Active trip — full-bleed map + DraggableSheet ────────────────────────
  if (activeTrip) {
    return (
      <Animated.View style={[styles.container, { opacity: tripFadeAnim }]}>
        {/* Layer 1: Full-screen map
            BUG-218: previously passed only `driverLocation` to RideMapView,
            so during an active trip the map showed neither pickup/dropoff
            markers nor the route polyline. The user reported "mapa sin
            marcadores ni linea de ruta". `useActiveTripMapData()` already
            existed and returns the correctly-shaped trip data (it's
            imported at the top of this file) — it was just never wired
            into the RideMapView props for the active-trip render path. */}
        <View style={StyleSheet.absoluteFillObject}>
          <ActiveTripMap
            mapRef={mapRef}
            driverLocation={driverLocation}
            onRecenter={handleRecenter}
            screenHeight={SCREEN_HEIGHT}
            followMode={followMode}
            onUserInteraction={handleUserMapInteraction}
          />
        </View>

        {/* Layer 2: Floating header */}
        <View style={[styles.floatingHeaderContainer, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
          <HomeHeader isOnline={isOnline} notifEnabled={notifCenterEnabled} />
        </View>

        {/* Layer 3: Trip DraggableSheet from bottom. Keyed by ride: a ride
            support assigns can replace the completed one TripCompleteView is
            showing (00628), and the new trip must not inherit its state
            (cargo photo flags, waypoints, open sheets). */}
        <DriverTripView key={activeTrip.id} />
      </Animated.View>
    );
  }

  // ── Idle / online / offline — Map + HomeBottomSheet ─────────────────────
  const firstRide = incomingRequests[0] ?? null;

  return (
    <View style={styles.container} onLayout={(e) => setContainerH(Math.round(e.nativeEvent.layout.height))}>
      {/* ── Layer 1: Full-screen map ──
           V4 — `simpleMapMode` short-circuits the noisier overlays
           (surge polygons, demand-hotspot pulses, peer drivers). The
           driver's own marker, popular_locations (already toggle-gated),
           and active-trip context (when applicable) stay visible. We
           keep the data hooks running in the background so toggling
           back to full mode is instant — only the visual layers are
           suppressed. */}
      <View style={StyleSheet.absoluteFillObject}>
        <RideMapView
          ref={mapRef}
          driverLocation={driverLocation}
          driverHeading={idleHeading}
          nearbyDrivers={vehiclePreview ? previewVehicles : (simpleMapMode ? [] : nearbyDrivers)}
          demandHotspots={simpleMapMode ? [] : demandHotspots}
          popularLocations={visiblePopularLocations}
          height={SCREEN_HEIGHT}
          darkStyle
          onRecenter={handleRecenter}
          // Float the recenter button bottom-right, just above the sheet's real height, and keep
          // the driver's own marker in the map the sheet leaves (TG-110: both assumed a 45 % sheet).
          recenterBottom={homeMap.recenterBottom}
          recenterSide={homeMap.recenterSide}
          idleCameraPadding={homeSheetH > 0 ? { paddingTop: homeMap.paddingTop, paddingBottom: homeMap.paddingBottom } : undefined}
          vehicleType={ownVehicleType}
        />
        {/* Subtle dim when offline */}
        {!isOnline && (
          <View style={styles.offlineDimOverlay} pointerEvents="none" />
        )}
      </View>

      {/* ── Layer 1.5: Top scrim ── Darkens the status-bar zone so the system
           clock and the map's own labels stay legible over the map. Before
           this, map labels + the Mapbox scale bar collided with the status
           bar. pointerEvents=none so map gestures pass straight through. */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(8,8,12,0.65)', 'rgba(8,8,12,0)']}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 56 }}
      />

      {/* ── Layer 2: Floating header + badges ── */}
      <View style={[styles.floatingHeaderContainer, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
        <HomeHeader isOnline={isOnline} notifEnabled={notifCenterEnabled} />
      </View>

      {/* N5 — popular pickup/dropoff clusters toggle. Floats on the
           right edge just below the header. (The recenter button now
           floats bottom-right above the sheet — see RideMapView's
           recenterBottom — so it no longer shares this column.)
           Visible only while online AND when the historical aggregate
           actually has clusters nearby: offline the map overlay is hidden
           anyway, and with an empty aggregate the toggle would paint
           nothing — a dead switch that reads as a broken feature. */}
      {mapControls.tops.popular != null && (
        <Pressable
          onPress={() => setPopularLocationsEnabled((p) => !p)}
          accessibilityRole="switch"
          accessibilityState={{ checked: popularLocationsEnabled }}
          accessibilityLabel={t('home.popular_zones_toggle', { defaultValue: 'Mostrar zonas populares' })}
          style={{
            position: 'absolute',
            top: mapControls.tops.popular,
            right: 12,
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: popularLocationsEnabled
              ? '#FF4D00'
              : 'rgba(8, 8, 12, 0.7)',
            borderWidth: 1,
            borderColor: popularLocationsEnabled
              ? '#FF4D00'
              : 'rgba(255, 255, 255, 0.12)',
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#000',
            shadowOpacity: 0.25,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 4,
          }}
        >
          <Ionicons
            name={popularLocationsEnabled ? 'pin' : 'pin-outline'}
            size={20}
            color="#FFFFFF"
          />
        </Pressable>
      )}

      {/* V4 — simple map mode toggle. Stacks below the popular zones
           toggle on the right edge. When ON, the busier overlays
           (surge polygons, demand pulses, peer drivers) and their
           top-of-screen banners are suppressed so the map reads as
           a calm navigation surface. Visual mirrors the popular zones
           toggle: filled icon when active, outline when off. */}
      {mapControls.tops.simple != null && (
        <MapRoundButton
          top={mapControls.tops.simple}
          onPress={toggleSimpleMapMode}
          accessibilityRole="switch"
          checked={simpleMapMode}
          active={simpleMapMode}
          accessibilityLabel={t('home.simple_map_toggle', { defaultValue: 'Modo de mapa simple' })}
        >
          <Ionicons
            name={simpleMapMode ? 'eye-off' : 'eye-off-outline'}
            size={20}
            color="#FFFFFF"
          />
        </MapRoundButton>
      )}

      {/* Pre-launch QA — vehicle preview toggle. Dev/demo builds only
           (never rendered in production). When ON, the map shows
           synthetic moving vehicles so the team can preview how peer
           markers render before real drivers are online. */}
      {mapControls.tops.preview != null && (
        <Pressable
          onPress={toggleVehiclePreview}
          accessibilityRole="switch"
          accessibilityState={{ checked: vehiclePreview }}
          accessibilityLabel="Vehículos de prueba"
          style={({ pressed }) => ({
            position: 'absolute',
            top: mapControls.tops.preview,
            right: 12,
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: vehiclePreview ? '#FF4D00' : 'rgba(8, 8, 12, 0.7)',
            borderWidth: 1,
            borderColor: vehiclePreview ? '#FF4D00' : 'rgba(255, 255, 255, 0.12)',
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#000',
            shadowOpacity: 0.25,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 4,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Ionicons name="car-sport" size={20} color="#FFFFFF" />
        </Pressable>
      )}

      {/* Crowdsourcing — "Sugerir lugar" floating button.
           Lets the driver add a new POI from anywhere they are. Coords
           snapshot at the moment they tap so the form has stable input.
           Sits below the simple-map toggle on the right edge. */}
      {mapControls.tops.suggest != null && driverLocation && (
        <MapRoundButton
          top={mapControls.tops.suggest}
          onPress={() => {
            setSubmitPoiCoords({
              lat: driverLocation.latitude,
              lng: driverLocation.longitude,
            });
            setSubmitPoiOpen(true);
          }}
          accessibilityRole="button"
          accessibilityLabel={t('home.suggest_poi', { defaultValue: 'Sugerir lugar nuevo' })}
        >
          <Ionicons name="add" size={26} color="#FFFFFF" />
        </MapRoundButton>
      )}

      {/* SubmitPoiSheet — controlled by submitPoiOpen + submitPoiCoords */}
      {submitPoiCoords && (
        <SubmitPoiSheet
          visible={submitPoiOpen}
          onClose={() => setSubmitPoiOpen(false)}
          lat={submitPoiCoords.lat}
          lng={submitPoiCoords.lng}
          supabase={getSupabaseClient()}
        />
      )}

      {/* Top floating badges.
           UX: the old "Alta demanda" chip was vague — drivers couldn't tell
           if there's 1 hotspot or 20, or how far the nearest was. Now the
           banner states the count and, when we know it, the distance to the
           closest zone — information that actually helps the driver decide
           to move. Still non-interactive (map gestures).
           V4 — hidden in simple map mode (the underlying layer is also
           suppressed, so the banner would be lying about what's on screen). */}
      {isOnline && !simpleMapMode && demandHotspots.length > 0 && (
        <View
          style={{
            position: 'absolute',
            left: 16,
            right: 16,
            top: insets.top + 64,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            backgroundColor: 'rgba(255,77,0,0.18)',
            borderWidth: 1,
            borderColor: 'rgba(255,77,0,0.45)',
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderRadius: 14,
          }}
          pointerEvents="none"
        >
          <Ionicons name="flame" size={20} color={colors.brand.orange} />
          <View style={{ flex: 1 }}>
            <RNText style={{ color: '#FFE4D3', fontSize: 14, fontWeight: '700', fontFamily: 'Inter' }}>
              {demandHotspots.length === 1
                ? t('home.hotspots_one', { defaultValue: '1 zona con alta demanda' })
                : t('home.hotspots_many', { count: demandHotspots.length })}
            </RNText>
            {nearestHotZone && (
              <RNText style={{ color: 'rgba(255,228,211,0.7)', fontSize: 11, fontFamily: 'Inter', marginTop: 2 }}>
                {t('home.hotspot_nearest', {
                  km: (nearestHotZone.distance / 1000).toFixed(1),
                })}
              </RNText>
            )}
          </View>
        </View>
      )}

      {/* ── Layer 3: HomeBottomSheet (Midnight Ember v2) ── */}
      <HomeBottomSheet
        tripFeedback={<>
          {offerFailure && offerFailure.driverId === profile?.id && (
            <TripNotice surface="home" tone="danger" alert text={offerFailure.message} style={{ marginBottom: 10 }} />
          )}
          {/* m3 R2: off shift, the line under "Conectarme" is the one connection notice. */}
          <TripActionFeedback surface="home" connectionNotice={isOnline} style={{ marginBottom: 10 }} />
        </>}
        isOnline={isOnline}
        isOnBreak={isOnBreak}
        isIneligible={isIneligible}
        toggling={toggling}
        togglingBreak={togglingBreak}
        needsSelfieCheck={needsCheck || isProcessing}
        isSelfieProcessing={isProcessing}
        selfieLoading={selfieLoading}
        notificationsBlocked={notificationsBlocked}
        locationMissing={positionMissing}
        onRetryLocation={retryPosition}
        todayEarnings={todayEarnings}
        onRetryEarnings={retryEarnings}
        yesterdayEarnings={yesterdayEarnings}
        userName={user?.full_name?.split(' ')[0] ?? user?.full_name}
        navCountdown={navCountdown}
        nearestHotZone={nearestHotZone}
        nearestHotspot={nearestHotspot}
        fatigueLevel={fatigueLevel}
        sessionHours={sessionHours}
        whatsappGroupUrl={whatsappBannerDismissed ? null : whatsappGroupUrl}
        credit={credit.amount}
        creditStale={credit.stale}
        lastRideEarning={lastRideEarning}
        topInset={sheetTopInset}
        containerHeight={homeContainerH || undefined}
        onSheetHeight={setHomeSheetH}
        onLowestHeight={setHomeSheetLowestH}
        systemDropTime={systemDrop ? formatTime(systemDrop.dropAt) : null}
        workVehicleLabel={workVehicleLabel}
        workVehicleType={ownVehicleType}
        onChangeVehicle={() => router.push('/profile/vehicles')}
        offerPauseTime={offerPausedUntil ? formatTime(offerPausedUntil) : null}
        onDismissSystemDrop={() => setDismissedDropAt(systemDrop?.dropAt ?? null)}
        emailNotice={emailNotice}
        deliveryMode={deliveryMode}
        deliveryModeSaving={deliveryModeSaving}
        onSetDeliveriesOnly={setDeliveriesOnly}
        onToggleOnline={handleToggleOnline}
        onToggleBreak={handleToggleBreak}
        onSubmitSelfie={submitSelfie}
        onCancelAutoNav={cancelAutoNav}
        onNoticeShown={setShownNotice}
        onGoToSuggestion={(lat, lng) => {
          trackValidationEvent('driver_suggestion_followed', {
            distance_km: nearestHotspot?.distance,
            live_count: nearestHotspot?.liveCount,
          });
          openNavigation(lat, lng);
        }}
        onOpenNotificationSettings={() => {
          // Android never re-prompts after a denial — system Settings is the
          // only way back. The banner clears itself on the next foreground
          // (useNotificationsBlocked re-checks on AppState 'active').
          Linking.openSettings().catch(() => { /* no Settings intent */ });
        }}
        onJoinWhatsapp={openWhatsappGroup}
        onDismissWhatsapp={dismissWhatsappBanner}
        onResendEmailLink={resendEmailLink}
        onDismissEmailNotice={dismissEmailNotice}
        ctaScaleAnim={ctaScaleAnim}
        onCtaPressIn={onCtaPressIn}
        onCtaPressOut={onCtaPressOut}
      />

      {/* Blocking location permission — resumes the toggle once granted */}
      <LocationPermissionSheet
        visible={showLocationSheet}
        onClose={() => setShowLocationSheet(false)}
        onGranted={handleToggleOnline}
      />

      {/* ── Layer 4: Incoming ride modal overlay ── */}
      {firstRide && !activeTrip && (
        <View style={styles.incomingOverlay} pointerEvents="box-none">
          <View style={styles.incomingOverlayDim} />
          {/* The same margin on both sides keeps the card centered; a tall one stops at the status bar. */}
          <View style={[styles.incomingCardContainer, { marginVertical: insets.top }]}>
            <IncomingRideCard
              ride={firstRide}
              onAccept={() => handleAccept(firstRide.id)}
              onReject={handleReject}
              onExpire={() => handleExpire(firstRide.id)}
              driverCustomRateCup={profile?.custom_per_km_rate_cup ?? null}
              serviceConfig={serviceConfigs[firstRide.service_type] ?? null}
            />
            {incomingRequests.length > 1 && (
              <FlatList
                data={incomingRequests.slice(1)}
                renderItem={renderRequest}
                keyExtractor={(item) => item.id}
                showsVerticalScrollIndicator={false}
                style={{ marginTop: 8, maxHeight: 160 }}
              />
            )}
          </View>
        </View>
      )}
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  // ════════════════════════════════════════════════════════════════════════════
  // MIDNIGHT EMBER — Premium dark theme with warm orange accents
  // ════════════════════════════════════════════════════════════════════════════

  container: {
    flex: 1,
    backgroundColor: '#0d0d1a',
  },

  // ── Offline dim overlay ──
  // PR E (2026-05-12): reduced from 0.45 → 0.18 because at 45% combined
  // with `darkStyle={true}` (navigation-night-v1) the offline map looked
  // almost pure black, especially on first install when the style/tiles
  // had not yet streamed in. Driver-Offline state is already communicated
  // by the bottom-sheet "CONECTARSE" CTA and the "Fuera de servicio"
  // header pill, so the dim is purely a "tonally calmer than online"
  // hint — 18% is enough to read it without hiding the map.
  offlineDimOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.18)',
  },

  // ── Header ──
  floatingHeaderContainer: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    zIndex: 10,
  },

  // ── Heatmap badge ──
  heatmapBadge: {
    position: 'absolute',
    left: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,77,0,0.15)',
    borderWidth: 1,
    borderColor: 'rgba(255,77,0,0.3)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
  },
  heatmapBadgeText: {
    color: colors.brand.orange,
    fontSize: 11,
    fontWeight: '600',
    fontFamily: 'Inter',
  },

  // ── Bottom panel (gradient — no hard edge) ──
  bottomPanelGradient: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    paddingTop: 50,
  },

  // ── Banners ──
  alertBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: 'rgba(26,5,5,0.9)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.25)',
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
  },
  alertText: {
    color: '#fca5a5',
    fontSize: 13,
    fontFamily: 'Inter',
    lineHeight: 18,
  },
  alertLink: {
    color: '#ef4444',
    fontSize: 12,
    fontWeight: '600',
    fontFamily: 'Inter',
    marginTop: 4,
  },
  omegaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(26,17,0,0.9)',
    borderWidth: 1,
    borderColor: 'rgba(245,158,11,0.25)',
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
  },
  omegaBannerTitle: {
    color: '#fcd34d',
    fontSize: 13,
    fontWeight: '600',
    fontFamily: 'Inter',
  },
  omegaBannerSub: {
    color: '#9ca3af',
    fontSize: 11,
    fontFamily: 'Inter',
    marginTop: 2,
  },
  omegaCancelBtn: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  omegaCancelText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
    fontFamily: 'Inter',
  },

  // ── Offline greeting (dramatic typography) ──
  offlineGreeting: {
    alignItems: 'center',
    marginBottom: 10,
    paddingTop: 8,
  },
  greetingPrefix: {
    fontSize: 14,
    fontWeight: '500',
    color: '#FF8A5C',
    fontFamily: 'Inter',
    letterSpacing: 6,
    textTransform: 'uppercase',
  },
  greetingName: {
    fontSize: 42,
    fontWeight: '900',
    color: '#ffffff',
    fontFamily: 'Inter',
    letterSpacing: 4,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  greetingMotivation: {
    fontSize: 13,
    fontWeight: '400',
    color: 'rgba(255,255,255,0.4)',
    fontFamily: 'Inter',
    letterSpacing: 1,
  },

  // ── Radar sweep searching indicator ──
  radarContainer: {
    alignItems: 'center',
    marginBottom: 14,
  },
  radarTrack: {
    width: '80%',
    height: 2,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 1,
    overflow: 'hidden',
    marginBottom: 10,
  },
  radarSweep: {
    position: 'absolute',
    width: 80,
    height: 2,
  },
  radarSweepGradient: {
    flex: 1,
    borderRadius: 1,
  },
  searchingText: {
    color: 'rgba(255,255,255,0.45)',
    fontSize: 13,
    fontFamily: 'Inter',
  },

  // ── Search bar wrapper (orange accent) ──
  searchBarWrapper: {
    marginBottom: 12,
    borderLeftWidth: 2,
    borderLeftColor: '#FF4D00',
    borderRadius: 12,
    overflow: 'hidden',
  },

  // ── Stat cards (individual earnings) ──
  earningsCards: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  statCard: {
    flex: 1,
    backgroundColor: 'rgba(20,20,30,0.85)',
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  statCardAccent: {
    borderColor: 'rgba(255,77,0,0.25)',
  },
  statCardLabel: {
    fontSize: 11,
    color: '#6b7280',
    fontFamily: 'Inter',
    fontWeight: '500',
    marginTop: 6,
    marginBottom: 3,
  },
  statCardValue: {
    fontSize: 20,
    color: '#fff',
    fontFamily: 'Inter',
    fontWeight: '700',
  },

  // ── Break banner ──
  breakBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(245,158,11,0.1)',
    borderRadius: 12,
    paddingVertical: 7,
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  breakBannerText: {
    color: '#fbbf24',
    fontSize: 12,
    fontFamily: 'Inter',
    fontWeight: '500',
  },

  // ── CTA "The Ignition Portal" ──
  ctaCircleContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 6,
    paddingVertical: 10,
  },
  ctaRing: {
    position: 'absolute',
    width: 130,
    height: 130,
    borderRadius: 65,
    borderWidth: 1.5,
    borderColor: '#FF4D00',
  },
  ctaCircle: {
    width: 130,
    height: 130,
    borderRadius: 65,
    alignItems: 'center',
    justifyContent: 'center',
    ...Platform.select({
      web: { boxShadow: '0 0 40px rgba(255,77,0,0.5), 0 0 80px rgba(255,77,0,0.2), inset 0 0 30px rgba(255,140,92,0.15)' } as any,
      default: { shadowColor: '#FF4D00', shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.6, shadowRadius: 30, elevation: 15 },
    }),
  },
  ctaCircleOnline: {
    width: 70,
    height: 70,
    borderRadius: 35,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15,15,25,0.95)',
    borderWidth: 2,
    borderColor: 'rgba(239,68,68,0.5)',
  },
  ctaLabel: {
    color: '#FF8A5C',
    fontSize: 12,
    fontWeight: '700',
    fontFamily: 'Inter',
    letterSpacing: 4,
    textTransform: 'uppercase',
    marginTop: 20,
  },
  ctaLabelOnline: {
    color: '#ef4444',
    letterSpacing: 2,
    fontSize: 11,
    marginTop: 12,
  },
  toggleBtnDisabled: {
    opacity: 0.5,
  },

  // ── Break button ──
  breakBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    paddingVertical: 11,
    marginBottom: 4,
  },
  breakBtnActive: {
    backgroundColor: colors.brand.orange,
  },
  breakBtnInactive: {
    backgroundColor: 'rgba(20,20,30,0.6)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  breakBtnText: {
    fontSize: 14,
    fontWeight: '600',
    fontFamily: 'Inter',
    color: '#9ca3af',
  },

  // ── Incoming ride overlay ──
  incomingOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 100,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  incomingOverlayDim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.8)',
  },
  incomingCardContainer: {
    flexShrink: 1,
    position: 'relative',
    zIndex: 101,
  },
});

// ─── Root export ──────────────────────────────────────────────────────────────
export default function DriverHomeScreen() {
  return <NativeDriverHomeScreen />;
}
