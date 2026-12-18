import type { RideCancelExpectation } from '@tricigo/api/services/ride';
import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { View, Pressable, Linking, Alert, ActivityIndicator, Dimensions, Animated, ScrollView, Keyboard, AppState } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { StatusStepper } from '@tricigo/ui/StatusStepper';
import { StopsList } from '@tricigo/ui';
import { formatTRC, formatCUP, haversineDistance, logger, formatArrivalTime, buildShareUrl, triggerHaptic, riderExpectedFareCup, riderExpectedFareTrc, isFinishAwaitingRider, canInviteToSplit, requesterShareTrc, splitAmountTrc, usablePosition, serviceMarkerType, formatPhoneForDisplay } from '@tricigo/utils';
import { RIDE_CONFIG } from '@/config/ride';
import { useShownAddress } from '@/lib/useShownAddress';
import { useTranslation } from '@tricigo/i18n';
import Toast from 'react-native-toast-message';
import * as Clipboard from 'expo-clipboard';
import { isTripShared, shareRideLink } from '@/lib/sharedTrip';
import { rideShareDeps } from '@/lib/rideShareDeps';
import { forgetRideShareToken, rememberRideShareToken } from '@/lib/rideShareToken';
import { useRideSharedMark } from '@/hooks/useRideSharedMark';
import { incidentService, rideService, trustedContactService, getSupabaseClient } from '@tricigo/api';
import type { RideSplit } from '@tricigo/types';
import { useRideStore } from '@/stores/ride.store';
import { colors, darkColors, cubanLight, cubanDark } from '@tricigo/theme';
import { useRideActions } from '@/hooks/useRide';
import { useAuthStore } from '@/stores/auth.store';
import { useThemeStore } from '@/stores/theme.store';
import { RideMapView } from '@/components/RideMapView';
import { TripActionBar } from '@/components/TripActionBar';
import { useDriverPositionWithCache } from '@/hooks/useDriverPosition';
import { useUnreadChatCount } from '@/hooks/useUnreadChatCount';
import { useRoutePolyline } from '@/hooks/useRoutePolyline';
import { useDriverToPickupRoute, useLiveDriverRoute } from '@/hooks/useDriverToPickupRoute';
import { useETA } from '@/hooks/useETA';
import { useTripProgress } from '@/hooks/useTripProgress';
import { TripProgressBar } from '@tricigo/ui/TripProgressBar';
import { ArrivalBanner } from '@/components/ArrivalBanner';
import { RouteSummary } from '@tricigo/ui/RouteSummary';
import { ETABadge } from '@tricigo/ui/ETABadge';
import { DriverCard } from '@tricigo/ui/DriverCard';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { CancelRideSheet } from '@/components/CancelRideSheet';
import { FareSplitSheet } from '@/components/FareSplitSheet';
import { SafetySheet } from '@/components/SafetySheet';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { ConfirmLocationScreen } from '@/components/ConfirmLocationScreen';
import { ConfettiOverlay } from '@/components/ConfettiOverlay';
import { ArrivalCard } from '@/components/ArrivalCard';
import { RideFinishConfirmCard } from '@/components/RideFinishConfirmCard';
import { RidePaymentLine } from '@/components/RidePaymentLine';
import { finishCashFallbackApplies, isChargedSplit, riderExpectedFareText } from '@tricigo/utils';
import { ProximityBanner, PROXIMITY_BANNER_HEIGHT } from '@/components/ProximityBanner';
import { useProximityAlert } from '@/hooks/useProximityAlert';
import { isDeliveryRide, rideCopyKey } from '@/lib/deliveryCopy';
import { arrivedFarFromPin, destinationArrivalBodyKey, destinationArrivalTitleKey } from '@/lib/arrivalCopy';
import { useRideDeliveryDetails } from '@/hooks/useRideDeliveryDetails';
import { useMapDetail } from '@/hooks/useMapDetail';
import type { GeoPoint, RideEtaPhase, TripRoute } from '@tricigo/utils';
import { getRouteETA } from '@/services/mapbox.service';
import { pickRideEtaMinutes, pickTripRoute, rideEtaPhase, sameStops, tripLeftGuessM, vehicleTripMinutes } from '@tricigo/utils';
import { rideFlowContentEndPadding } from '@/lib/rideFlowLayout';

/** The status title is the panel's second child (index 1); see the ScrollView below. */
const STATUS_TITLE_CHILD_INDEX = 1;

/** Wait before asking again for the stops when a request for them failed. */
const STOPS_RETRY_MS = 5_000;

/** A previous Directions measure may bridge a slow request within these limits. */
const ROUTE_ETA_MAX_DISTANCE_M = 300;
const ROUTE_ETA_MAX_AGE_MS = 60_000;

export function RideActiveView() {
  const { t } = useTranslation('rider');
  const { shownAddress } = useShownAddress();
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const insets = useSafeAreaInsets();
  const { mapDetail } = useMapDetail();

  // QA R9-05: a delivery's sender is usually not in the car, so the trip copy is wrong for them.
  const isDelivery = useRideStore((s) => isDeliveryRide(s.activeRide));
  const farFromPin = useRideStore((s) => arrivedFarFromPin(s.activeRide));

  const RIDE_STEPS = [
    { key: 'accepted', label: t('ride.status_accepted') },
    { key: 'driver_en_route', label: t('ride.status_driver_en_route') },
    { key: 'arrived_at_pickup', label: t('ride.status_arrived_at_pickup') },
    { key: 'in_progress', label: t(rideCopyKey('ride.status_in_progress', isDelivery)) },
    { key: 'arrived_at_destination', label: t(rideCopyKey('ride.status_arrived_at_destination', isDelivery), { defaultValue: 'At destination' }) },
  ];
  const activeRide = useRideStore((s) => s.activeRide);
  const [answeredFinishRequests, setAnsweredFinishRequests] = useState<ReadonlySet<string>>(() => new Set());
  const finishRequestKey = activeRide?.finish_requested_at
    ? `${activeRide.id}:${activeRide.finish_requested_at}`
    : null;
  const rideWithDriver = useRideStore((s) => s.rideWithDriver);
  const isLoading = useRideStore((s) => s.isLoading);
  const addSplit = useRideStore((s) => s.addSplit);
  const updateSplit = useRideStore((s) => s.updateSplit);
  const refreshSplits = useRideStore((s) => s.refreshSplits);
  const splits = useRideStore((s) => s.splits);
  const [splitSheetVisible, setSplitSheetVisible] = useState(false);
  const userId = useAuthStore((s) => s.user?.id);
  const userFullName = useAuthStore((s) => s.user?.full_name ?? null);
  const { cancelRide } = useRideActions();
  const driverPosState = useDriverPositionWithCache(activeRide?.id ?? null);
  const driverPosition = driverPosState.position;
  // Bug B: unread-message badge for the fixed TripActionBar chat button.
  const { count: unreadChatCount, markRead: markChatRead } = useUnreadChatCount(
    activeRide?.id ?? null,
  );

  // Waypoints state — declared early so useRoutePolyline below can
  // include them in the route fetch. State is populated by a useEffect
  // further down (initial fetch + realtime subscription).
  const [waypoints, setWaypoints] = useState<Array<{ id: string; address: string; sort_order: number; latitude: number; longitude: number; arrived_at?: string | null; departed_at?: string | null }>>([]);

  // Route polyline through pickup → waypoints → dropoff. Recomputes
  // automatically when a stop is added (waypoints state changes →
  // JSON.stringify dep in useRoutePolyline re-fetches).
  const waypointPoints = useMemo(
    () =>
      waypoints
        .filter((w) => typeof w.latitude === 'number' && typeof w.longitude === 'number')
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((w) => ({ latitude: w.latitude, longitude: w.longitude })),
    [waypoints],
  );
  // Keep a stop visible until departure, even while the driver waits there.
  const visibleWaypoints = useMemo(
    () => [...waypoints]
      .filter((w) => !w.departed_at && Number.isFinite(w.latitude) && Number.isFinite(w.longitude))
      .sort((a, b) => a.sort_order - b.sort_order),
    [waypoints],
  );
  // TG-71: arrival completes the routing leg. Do not route back through a
  // stop the driver has already marked, even if departure is still pending.
  const pendingWaypoints = useMemo(
    () => visibleWaypoints.filter((w) => !w.arrived_at),
    [visibleWaypoints],
  );
  const visibleWaypointPoints = useMemo(
    () => visibleWaypoints.map((w) => ({ latitude: w.latitude, longitude: w.longitude })),
    [visibleWaypoints],
  );
  const pendingWaypointPoints = useMemo(
    () => pendingWaypoints.map((w) => ({ latitude: w.latitude, longitude: w.longitude })),
    [pendingWaypoints],
  );
  const waypointStatuses = useMemo<Array<'pending' | 'current' | 'completed'>>(() => {
    let currentAssigned = false;
    return visibleWaypoints.map((w) => {
      if (w.arrived_at) return 'completed';
      if (currentAssigned) return 'pending';
      currentAssigned = true;
      return 'current';
    });
  }, [visibleWaypoints]);
  const waypointNumbers = useMemo(() => visibleWaypoints.map((w) => w.sort_order), [visibleWaypoints]);
  const routeData = useRoutePolyline(
    activeRide?.pickup_location ?? null,
    activeRide?.dropoff_location ?? null,
    waypointPoints,
  );

  /**
   * BUG-279 — live driver→dropoff polyline that follows the driver's
   * actual path during the trip. Replaces the static pickup→dropoff
   * polyline once the trip starts (`in_progress` / `arrived_at_destination`).
   *
   * Why this hook exists:
   *   - useRoutePolyline returns a STATIC route from pickup to dropoff.
   *     It never updates while the driver moves — if the driver takes a
   *     parallel street or a shortcut, the line stays glued to the
   *     original path while the marker drifts off it. User reported:
   *     "si el driver cambia la ruta, el client no actualiza la nueva
   *     ruta del driver, es como si mantuviese su ruta fija".
   *   - useLiveDriverRoute (new in BUG-279) refetches OSRM whenever the
   *     driver deviates >50m from the polyline, so the line tracks the
   *     real path.
   *
   * UX choice (Option A): during in_progress we REPLACE the static line
   * with the live driver→dropoff line. We do not show both — keeps the
   * map clean and matches Uber/Lyft behavior. If we ever want to show
   * the "originally planned" route faded behind, swap to Option B.
   *
   * Add-stop: pendingWaypointPoints are passed so the live route threads
   * driver → pending stops → dropoff. Without this it pointed straight at
   * the dropoff and a newly added stop never appeared on the map.
   */
  const isInProgress = activeRide?.status === 'in_progress'
    || activeRide?.status === 'arrived_at_destination';
  const liveDriverToDropoffRoute = useLiveDriverRoute(
    driverPosition,
    activeRide?.dropoff_location ?? null,
    isInProgress,
    pendingWaypointPoints,
  );

  // The polyline we hand to the map: live during the trip, static otherwise.
  // Each route knows the stops it was asked for. While the live one still skips
  // a stop just added, the planned route through it is drawn and measured.
  const plannedRoute = useMemo<TripRoute | null>(
    () => (routeData.coordinates ? { coordinates: routeData.coordinates, stops: routeData.stops } : null),
    [routeData.coordinates, routeData.stops],
  );
  const tripRoute = isInProgress
    ? pickTripRoute(liveDriverToDropoffRoute, plannedRoute, waypointPoints, pendingWaypointPoints)
    : plannedRoute;
  const routeCoordinates = tripRoute?.coordinates ?? null;
  // A length planned through other stops is another trip's.
  const plannedDistanceM = sameStops(routeData.stops, waypointPoints) ? routeData.distanceM : null;

  const driverToPickupRoute = useDriverToPickupRoute(
    driverPosition,
    activeRide?.pickup_location ?? null,
    activeRide?.status ?? null,
  );
  const { etaMinutes, etaPhase, etaStops, isCalculating } = useETA({
    driverLocation: driverPosition,
    pickupLocation: activeRide?.pickup_location ?? null,
    dropoffLocation: activeRide?.dropoff_location ?? null,
    rideStatus: activeRide?.status ?? null,
    estimatedDurationS: activeRide?.estimated_duration_s,
    pendingStops: pendingWaypointPoints,
    // TG-107: the vehicle's minutes, as at booking, not the router's car time.
    serviceType: activeRide?.service_type ?? null,
  });

  // Arrival banner states
  const [showDestinationBanner, setShowDestinationBanner] = useState(false);
  const prevStatusRef = useRef(activeRide?.status);

  useEffect(() => {
    const prev = prevStatusRef.current;
    const curr = activeRide?.status;
    prevStatusRef.current = curr;

    if (curr === 'arrived_at_destination' && prev !== 'arrived_at_destination') {
      setShowDestinationBanner(true);
    }
  }, [activeRide?.status]);

  // Haptic feedback on ride status transitions
  const prevHapticStatusRef = useRef(activeRide?.status);
  useEffect(() => {
    if (!activeRide?.status) return;
    const prev = prevHapticStatusRef.current;
    prevHapticStatusRef.current = activeRide.status;
    if (prev === activeRide.status) return;

    const hapticMap: Record<string, string> = {
      accepted: 'success',
      arrived_at_pickup: 'success',
      in_progress: 'medium',
      arrived_at_destination: 'success',
    };
    const hapticType = hapticMap[activeRide.status];
    if (hapticType) triggerHaptic(hapticType as any);
  }, [activeRide?.status]);

  // INFRA-2: Mapbox Directions route ETA (more accurate than haversine).
  // TG-71: tagged with the leg it measured, so a figure for the pickup is never
  // shown once the driver arrived, nor the trip's own duration as the wait. And
  // with the stops it went through, so one measured through other stops goes.
  const [routeETA, setRouteETA] = useState<{ durationMinutes: number; distanceKm: number; nextStopMinutes?: number | null; phase: RideEtaPhase; stops: GeoPoint[]; origin: GeoPoint; rideId: string; measuredAt: number } | null>(null);
  // Latest-wins guard: getRouteETA fires on every driverPosition change, so a
  // slow older request could resolve after a newer one and overwrite a fresher
  // ETA. Only the most recent request may set state.
  const etaReqIdRef = useRef(0);

  useEffect(() => {
    const reqId = ++etaReqIdRef.current;
    if (!driverPosition || !activeRide) {
      setRouteETA(null);
      return;
    }

    // A new status drops any request still in flight for the previous leg.
    const phase = rideEtaPhase(activeRide.status);
    // Arrived (or not under way): there is no leg to measure. Measuring to the
    // dropoff while the driver waits at the pickup gave the trip's duration,
    // shown as "~12 min" next to "Tu conductor llegó" (TG-71).
    if (!phase) {
      setRouteETA(null);
      return;
    }

    const target = phase === 'pickup'
      ? { lat: activeRide.pickup_location?.latitude ?? 0, lng: activeRide.pickup_location?.longitude ?? 0 }
      : { lat: activeRide.dropoff_location?.latitude ?? 0, lng: activeRide.dropoff_location?.longitude ?? 0 };

    const stops = phase === 'dropoff' ? pendingWaypointPoints : [];
    const origin = { latitude: driverPosition.latitude, longitude: driverPosition.longitude };
    const rideId = activeRide.id;
    const measuredAt = Date.now();
    // Keep the last measure while recalculating the same itinerary. Render
    // limits its age and distance; a failed latest request discards it below.
    setRouteETA((eta) => eta && eta.rideId === rideId && eta.phase === phase
      && sameStops(eta.stops, stops) ? eta : null);

    let cancelled = false;
    getRouteETA(
      { lat: driverPosition.latitude, lng: driverPosition.longitude },
      target,
      stops.map((s) => ({ lat: s.latitude, lng: s.longitude })),
      activeRide.service_type,
    ).then((result) => {
      if (!cancelled && etaReqIdRef.current === reqId) {
        setRouteETA(result ? { ...result, phase, stops, origin, rideId, measuredAt } : null);
      }
    });
    return () => { cancelled = true; };
  }, [driverPosition?.latitude, driverPosition?.longitude, activeRide?.id, activeRide?.status, activeRide?.service_type, pendingWaypointPoints]);

  // One arrival figure per status (TG-71): Mapbox first, then the useETA hook,
  // each only when it measured this status's leg, through the stops still
  // pending. None once the driver arrived.
  // R1-01: bridge small movements during a slow request, but a measure cannot
  // remain authoritative indefinitely when Directions does not answer.
  const currentRouteETA = routeETA && routeETA.rideId === activeRide?.id
    && routeETA.phase === rideEtaPhase(activeRide?.status)
    && driverPosition && haversineDistance(routeETA.origin, driverPosition) <= ROUTE_ETA_MAX_DISTANCE_M
    && Date.now() - routeETA.measuredAt <= ROUTE_ETA_MAX_AGE_MS
    && sameStops(routeETA.stops, routeETA.phase === 'dropoff' ? pendingWaypointPoints : []) ? routeETA : null;
  const displayEtaMinutes = pickRideEtaMinutes(activeRide?.status, [
    currentRouteETA ? { phase: currentRouteETA.phase, minutes: currentRouteETA.durationMinutes, stops: currentRouteETA.stops } : null,
    { phase: etaPhase, minutes: etaMinutes, stops: etaStops },
  ], pendingWaypointPoints);
  const nextStop = activeRide?.status === 'in_progress' ? visibleWaypoints[0] : undefined;
  // Without a route, the same vehicle model as every other figure here (TG-107).
  const nextStopGuess = driverPosition && nextStop && activeRide
    ? vehicleTripMinutes(tripLeftGuessM(driverPosition, [], nextStop), activeRide.service_type)
    : null;
  const nextStopMinutes = nextStop
    ? nextStop.arrived_at ? 0 : currentRouteETA?.nextStopMinutes ?? nextStopGuess
    : null;
  const displayDistanceKm = currentRouteETA?.distanceKm ?? (
    driverPosition && activeRide?.pickup_location
      ? (haversineDistance(driverPosition, activeRide.pickup_location) / 1000)
      : null
  );

  // Trip progress (Uber-style progress bar during in_progress). Its minutes are
  // the screen's one figure for the dropoff leg; its distance is measured on
  // the route ahead of the driver (TG-71: it stayed at 0 % and the full trip).
  const tripProgress = useTripProgress({
    driverLocation: driverPosition,
    routeCoordinates: routeCoordinates,
    routeStops: tripRoute?.stops ?? null,
    totalDistanceM: plannedDistanceM ?? activeRide?.estimated_distance_m ?? null,
    etaMinutes: displayEtaMinutes,
    rideStatus: activeRide?.status ?? null,
    dropoffLocation: activeRide?.dropoff_location ?? null,
    // A route that was not asked to visit one of them (fetched before it was
    // added or loaded) does not move the bar (#1390 review).
    pendingStops: pendingWaypointPoints,
    routedDistanceRemainingM: currentRouteETA ? currentRouteETA.distanceKm * 1000 : null,
  });

  // Proximity alerts (driver ~2 min from pickup / approaching destination)
  const proximityAlert = useProximityAlert({
    rideId: activeRide?.id ?? null,
    rideStatus: activeRide?.status ?? null,
    etaMinutes: displayEtaMinutes,
    driverName: rideWithDriver?.driver_name ?? null,
    isDelivery,
  });

  // X3.2: Dynamic map height — 40% of screen
  const mapHeight = Math.round(Dimensions.get('window').height * 0.4);

  // X3.3: ETA pulse animation when < 3 minutes
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const pulseLoopRef = useRef<Animated.CompositeAnimation | null>(null);

  // I2: Green arrival banner scale animation
  const bannerScaleAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (displayEtaMinutes !== null && displayEtaMinutes > 0 && displayEtaMinutes < 3) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.05, duration: 800, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
        ]),
      );
      pulseLoopRef.current = loop;
      loop.start();
    } else {
      if (pulseLoopRef.current) {
        pulseLoopRef.current.stop();
        pulseLoopRef.current = null;
      }
      pulseAnim.setValue(1);
    }
    return () => {
      if (pulseLoopRef.current) {
        pulseLoopRef.current.stop();
        pulseLoopRef.current = null;
      }
    };
  }, [displayEtaMinutes, pulseAnim]);

  // I2: Trigger green banner animation on arrived_at_pickup
  useEffect(() => {
    if (activeRide?.status === 'arrived_at_pickup') {
      Animated.spring(bannerScaleAnim, {
        toValue: 1,
        tension: 80,
        friction: 8,
        useNativeDriver: true,
      }).start();
    } else {
      bannerScaleAnim.setValue(0);
    }
  }, [activeRide?.status, bannerScaleAnim]);

  // X2.1: Driver position timeout — show message instead of spinner after 30s
  const [positionTimeoutReached, setPositionTimeoutReached] = useState(false);
  const positionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (driverPosition) {
      // Position received — clear timeout and reset flag
      if (positionTimeoutRef.current) {
        clearTimeout(positionTimeoutRef.current);
        positionTimeoutRef.current = null;
      }
      setPositionTimeoutReached(false);
      return;
    }

    // driverPosition is null and ride is in accepted or driver_en_route
    if (
      activeRide?.status === 'accepted' ||
      activeRide?.status === 'driver_en_route'
    ) {
      if (!positionTimeoutRef.current) {
        positionTimeoutRef.current = setTimeout(() => {
          setPositionTimeoutReached(true);
          positionTimeoutRef.current = null;
        }, RIDE_CONFIG.POSITION_TIMEOUT_MS);
      }
    }

    return () => {
      if (positionTimeoutRef.current) {
        clearTimeout(positionTimeoutRef.current);
        positionTimeoutRef.current = null;
      }
    };
  }, [driverPosition, activeRide?.status]);

  // Driver-not-moving detection (4.2)
  const prevDriverPosRef = useRef<{ latitude: number; longitude: number; timestamp: number } | null>(null);
  const [driverNotMoving, setDriverNotMoving] = useState(false);

  useEffect(() => {
    if (!driverPosition || activeRide?.status !== 'driver_en_route') {
      // Reset when not in driver_en_route status or no position
      prevDriverPosRef.current = null;
      setDriverNotMoving(false);
      return;
    }

    const now = Date.now();
    const prev = prevDriverPosRef.current;

    if (!prev) {
      prevDriverPosRef.current = { latitude: driverPosition.latitude, longitude: driverPosition.longitude, timestamp: now };
      return;
    }

    const dist = haversineDistance(
      { latitude: prev.latitude, longitude: prev.longitude },
      { latitude: driverPosition.latitude, longitude: driverPosition.longitude },
    );

    if (dist > RIDE_CONFIG.DRIVER_NOT_MOVING_THRESHOLD_M) {
      // Driver moved significantly — reset tracking
      prevDriverPosRef.current = { latitude: driverPosition.latitude, longitude: driverPosition.longitude, timestamp: now };
      setDriverNotMoving(false);
    } else {
      // Driver hasn't moved much — check if 5 minutes have passed
      const elapsedMs = now - prev.timestamp;
      if (elapsedMs >= RIDE_CONFIG.DRIVER_NOT_MOVING_TIMEOUT_MS) {
        setDriverNotMoving(true);
      }
    }
  }, [driverPosition, activeRide?.status]);

  // Stale position (4.3): more than a minute old. The hook knows which clock each time
  // came from and checks it every second, so a driver who goes offline mid-ride trips
  // the banner even if nothing else redraws this screen.
  const positionIsStale = driverPosState.isStale;
  // TG-107: no arrival figure next to "Posición desactualizada". It was worked out from the
  // last position the server had, and "Llega en ~7 min" under the stale notice read as live.
  const shownEtaMinutes = positionIsStale ? null : displayEtaMinutes;

  // `waypoints` state is declared earlier (near the useRoutePolyline
  // call) so the route hook sees them. Only the add-stop UI state
  // lives here.
  const [addStopVisible, setAddStopVisible] = useState(false);
  const [addingStop, setAddingStop] = useState(false);
  const [mapPickerVisible, setMapPickerVisible] = useState(false);

  // X1.6: Use refs for subscription channels to ensure proper cleanup on ride change
  const waypointChannelRef = useRef<ReturnType<typeof rideService.subscribeToWaypoints> | null>(null);
  const splitChannelRef = useRef<ReturnType<typeof rideService.subscribeToSplits> | null>(null);
  // Only the latest request for the stops may write them.
  const stopsRequestRef = useRef(0);
  const refetchStopsRef = useRef<() => void>(() => {});

  // Fetch existing waypoints + subscribe to inserts AND updates (driver arrive/depart)
  useEffect(() => {
    // Clean up previous subscription before creating a new one
    if (waypointChannelRef.current) {
      const supabase = getSupabaseClient();
      supabase.removeChannel(waypointChannelRef.current);
      waypointChannelRef.current = null;
    }

    if (!activeRide) return;
    const rideId = activeRide.id;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const refetch = () => {
      clearTimeout(retry);
      const request = ++stopsRequestRef.current;
      rideService.getRideWaypoints(rideId)
        .then((wps) => {
          if (closed || request !== stopsRequestRef.current) return;
          setWaypoints(wps.map((wp) => ({
            id: wp.id,
            address: wp.address,
            sort_order: wp.sort_order,
            latitude: wp.location.latitude,
            longitude: wp.location.longitude,
            arrived_at: wp.arrived_at ?? null,
            departed_at: wp.departed_at ?? null,
          })));
        })
        // The first requests of a cold start are often lost, and nothing else
        // asks for the stops until one changes.
        .catch(() => {
          if (!closed && request === stopsRequestRef.current) retry = setTimeout(refetch, STOPS_RETRY_MS);
        });
    };
    refetchStopsRef.current = refetch;
    refetch();
    // The live channel does not deliver what happened while the app was away.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') refetch();
    });

    // Realtime payloads arrive with `location` as opaque GEOGRAPHY
    // hex (no latitude/longitude extracted). Instead of trying to
    // merge partial data, re-fetch the authoritative list through
    // the RPC so the state always has proper lat/lng.
    waypointChannelRef.current = rideService.subscribeToWaypoints(
      rideId,
      () => refetch(),
      () => refetch(),
    );

    return () => {
      closed = true;
      clearTimeout(retry);
      appState.remove();
      if (waypointChannelRef.current) {
        const supabase = getSupabaseClient();
        supabase.removeChannel(waypointChannelRef.current);
        waypointChannelRef.current = null;
      }
    };
  }, [activeRide?.id]);

  // Delivery details for cargo rides: the package card and the OTP card (the customer shares
  // the code with the recipient before drop-off). Non-blocking, and a failed read is tried
  // again (useRideDeliveryDetails, TG-107).
  const deliveryDetails = useRideDeliveryDetails(activeRide);

  // Subscribe to real-time split changes (invitations, acceptances, payments)
  useEffect(() => {
    // Clean up previous subscription before creating a new one
    if (splitChannelRef.current) {
      const supabase = getSupabaseClient();
      supabase.removeChannel(splitChannelRef.current);
      splitChannelRef.current = null;
    }

    if (!activeRide?.id || !activeRide.is_split) return;

    // The list itself is read by the effect below.
    splitChannelRef.current = rideService.subscribeToSplits(
      activeRide.id,
      // Bugfix: realtime callbacks are typed `Record<string, unknown>`
      // (opaque payload) but the store expects `RideSplit`. Narrow via
      // a `Partial<RideSplit>` cast; at runtime the payload is already
      // a ride_splits row, it's just that Supabase's generic callback
      // signature can't know that. No data change — just TS hygiene.
      (newSplit) => addSplit(newSplit as unknown as RideSplit),
      (updatedSplit) => updateSplit(updatedSplit as unknown as RideSplit),
    );

    return () => {
      if (splitChannelRef.current) {
        const supabase = getSupabaseClient();
        supabase.removeChannel(splitChannelRef.current);
        splitChannelRef.current = null;
      }
    };
  }, [activeRide?.id, activeRide?.is_split]);

  // Read the splits when the ride becomes split and again each time it moves
  // on: a declined invite deletes its row, and the channel above only hears
  // inserts and updates, so a decline would stay on screen as "Pendiente".
  // The store coordinates reads across all screens and preserves mutations.
  useEffect(() => {
    if (!activeRide?.id || !activeRide.is_split) return;
    const rideId = activeRide.id;
    refreshSplits(rideId, () => rideService.getSplitsForRide(rideId))
      .catch(() => {});
  }, [activeRide?.id, activeRide?.is_split, activeRide?.status, refreshSplits]);

  // I3: pending stop waiting for user confirmation + its fare delta preview.
  const [pendingStop, setPendingStop] = useState<
    | { address: string; location: GeoPoint; extraDistanceKm: number; extraFareCup: number; estimateFailed?: boolean }
    | null
  >(null);
  const [estimatingStop, setEstimatingStop] = useState(false);

  const handleAddStop = async (address: string, location: GeoPoint) => {
    if (!activeRide) return;
    // Dismiss the search keyboard before swapping to the confirm step so the
    // "Confirmar parada" button (at the bottom of the sheet) is never hidden
    // behind the keyboard.
    Keyboard.dismiss();
    // Guard against a malformed selection (geocoding miss / undefined coords):
    // without this we'd carry NaN into ride_waypoints and the confirm would
    // fail silently downstream.
    if (!Number.isFinite(location?.latitude) || !Number.isFinite(location?.longitude)) {
      Toast.show({
        type: 'error',
        text1: t('ride.add_stop_invalid_location', {
          defaultValue: 'No pudimos ubicar esa dirección. Prueba con otra.',
        }),
      });
      return;
    }
    setEstimatingStop(true);
    try {
      const existing = waypoints.map((w) => ({
        latitude: w.latitude,
        longitude: w.longitude,
      }));
      const { extraDistanceKm, extraFareCup } = await rideService.estimateWaypointAddition(
        activeRide.id,
        location.latitude,
        location.longitude,
        existing,
      );
      // The single add-stop sheet swaps from search → confirm purely off
      // `pendingStop`. We intentionally keep `addStopVisible` as-is (no second
      // Modal opened/closed in the same tick) to avoid the present-while-
      // dismissing race RN has with two overlapping modals.
      setPendingStop({ address, location, extraDistanceKm, extraFareCup });
    } catch (err) {
      logger.error('Failed to estimate waypoint addition', { error: String(err) });
      // Fall back to adding without a fare preview rather than blocking the
      // feature, but tell the user the preview is missing.
      Toast.show({
        type: 'info',
        text1: t('ride.estimate_stop_failed', {
          defaultValue: 'No pudimos calcular el costo extra. Puedes confirmar de todas formas.',
        }),
      });
      // Without an estimate the sheet says so instead of showing "+0" next to
      // a note that the amount is added (QA R8-09 review).
      setPendingStop({ address, location, extraDistanceKm: 0, extraFareCup: 0, estimateFailed: true });
    } finally {
      setEstimatingStop(false);
    }
  };

  const confirmAddStop = async () => {
    if (!activeRide || !pendingStop) return;
    setAddingStop(true);
    try {
      const wp = await rideService.addWaypointToActiveRide(
        activeRide.id,
        pendingStop.address,
        pendingStop.location.latitude,
        pendingStop.location.longitude,
      );
      // Merge coords we know locally (DB returns `location` as opaque
      // GEOGRAPHY WKB — ride.service.getRideWaypoints goes through an
      // RPC to extract lat/lng, but here we short-circuit with the
      // coords the user just picked so the map redraws immediately
      // without waiting for the re-fetch).
      const wpWithCoords = {
        ...(wp as unknown as Record<string, unknown>),
        latitude: pendingStop.location.latitude,
        longitude: pendingStop.location.longitude,
      } as typeof waypoints[number];
      // The live channel may have brought it already.
      setWaypoints((prev) => [...prev.filter((stop) => stop.id !== wpWithCoords.id), wpWithCoords]);
      // A list asked for before it was added does not have it: ask again.
      refetchStopsRef.current();
      setPendingStop(null);
      // The sheet is open while `addStopVisible || pendingStop`: clearing only
      // `pendingStop` swapped it back to the empty search (QA R6-07).
      setAddStopVisible(false);
      // The recalc trigger (mig 00386) just updated estimated_fare_cup /
      // distance / duration server-side. Realtime is disabled (BUG-277) and
      // the 3s watcher would otherwise lag, so refetch the ride now to show
      // the new fare + ETA instantly. Best-effort: the watcher (which now
      // detects estimated_* changes) covers it within ~3s if this fails.
      try {
        const fresh = await rideService.getRideById(activeRide.id, activeRide.customer_id);
        if (fresh) useRideStore.getState().updateRideFromRealtime(fresh);
      } catch {
        /* watcher will catch up */
      }
    } catch (err: unknown) {
      const errObj = err as Record<string, unknown> | null;
      if (typeof errObj?.message === 'string' && errObj.message === 'MAX_WAYPOINTS_REACHED') {
        // Limit reached — there's nothing the user can do from this sheet, so
        // close it instead of leaving a confirm button that re-fails on retry.
        Alert.alert('', t('ride.max_stops_active', { defaultValue: 'Máximo de paradas alcanzado' }));
        setPendingStop(null);
        setAddStopVisible(false);
      } else {
        // Surface every other failure (RLS rejection, bad coords, network
        // timeout) instead of swallowing it — the button used to re-enable
        // with no feedback, which read as "confirm does nothing". Keep
        // `pendingStop` set so the user can retry from the same sheet.
        logger.error('addWaypointToActiveRide failed', { error: String(err) });
        Toast.show({
          type: 'error',
          text1: t('ride.add_stop_failed', {
            defaultValue: 'No pudimos agregar la parada. Inténtalo de nuevo.',
          }),
        });
      }
    } finally {
      setAddingStop(false);
    }
  };

  // Cancel sheet state
  const cancelExpectation = useRef<RideCancelExpectation | undefined>(undefined);
  const cancelRideId = useRef<string | undefined>(undefined);
  const [cancelSheetVisible, setCancelSheetVisible] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [ratingImpact, setRatingImpact] = useState<import('@tricigo/types').CancellationRatingImpact | null>(null);

  // Phase 6: Arrival card dismissed state
  const [arrivalCardDismissed, setArrivalCardDismissed] = useState(false);

  // Reset arrival card when status changes away from arrived
  useEffect(() => {
    if (activeRide?.status !== 'arrived_at_pickup') {
      setArrivalCardDismissed(false);
    }
  }, [activeRide?.status]);

  // I4.1: Driver card expanded state
  const [driverExpanded, setDriverExpanded] = useState(false);

  // ── Phase 4: Share trip live ──
  const [isSharing, setIsSharing] = useState(false);

  // R2-06: the server creates the link on every accepted ride (for the trusted
  // contacts' SMS), so its presence alone does not mean the ride is shared.
  const { sharedByRider, markShared: markTripShared, clearShared } = useRideSharedMark(activeRide?.id);
  const [autoShareContacts, setAutoShareContacts] = useState(0);
  useEffect(() => {
    if (!userId || activeRide?.requester_rides_along === false) return;
    let cancelled = false;
    trustedContactService.getContacts(userId)
      .then((cs) => { if (!cancelled) setAutoShareContacts(cs.filter((c) => c.auto_share).length); })
      .catch(() => { /* no contacts known */ });
    return () => { cancelled = true; };
  }, [userId, activeRide?.requester_rides_along]);
  const tripShared = isTripShared({
    shareToken: activeRide?.share_token, sharedByRider,
    autoShareContacts: activeRide?.requester_rides_along === false ? 1 : autoShareContacts,
  });
  // Every button that sends the tracking link shares through here (R2-06).
  const shareDeps = useMemo(() => rideShareDeps(markTripShared), [markTripShared]);

  const handleShareTrip = useCallback(async () => {
    if (!activeRide) return;
    setIsSharing(true);
    try {
      let token = activeRide.share_token;
      if (!token) {
        token = await rideService.generateShareToken(activeRide.id);
        // Update local ride with new token
        rememberRideShareToken(activeRide.id, token);
      }
      const url = buildShareUrl(token);

      const shared = await shareRideLink(
        activeRide.id,
        { message: t('ride.share_message', { url }), url }, // iOS uses url
        shareDeps,
      );
      /* UX: Share.share() completes silently from the user's POV — they
         return from WhatsApp/SMS and see the same screen with no change.
         A light haptic + toast confirms "link compartido" so they know
         the loop closed. Only fires when the OS confirms the share
         actually happened (not on cancel/dismiss). */
      if (shared) {
        triggerHaptic('light');
        Toast.show({
          type: 'success',
          text1: t('ride.share_success_title', { defaultValue: 'Viaje compartido' }),
          text2: t('ride.share_success_body', { defaultValue: 'Puedes dejar de compartir desde este viaje.' }),
          visibilityTime: 2500,
        });
      }
    } catch (err: unknown) {
      // Share.share rejects on iOS if user cancels — ignore that
      const message = err instanceof Error ? err.message : '';
      if (message !== 'User did not share') {
        Toast.show({ type: 'error', text1: t('ride.share_failed') });
      }
    } finally {
      setIsSharing(false);
    }
  }, [activeRide, t, shareDeps]);

  // ── Share revocation ──
  const [isRevoking, setIsRevoking] = useState(false);

  const handleRevokeShare = useCallback(async () => {
    if (!activeRide || !userId) return;
    setIsRevoking(true);
    try {
      await rideService.revokeShareToken(activeRide.id, userId);
      forgetRideShareToken(activeRide.id);
      await clearShared();
      Toast.show({ type: 'success', text1: t('ride.share_revoked', { defaultValue: 'Se dejó de compartir' }) });
    } catch (err: unknown) {
      Toast.show({ type: 'error', text1: t('ride.share_revoke_failed', { defaultValue: 'Error al dejar de compartir' }) });
      logger.error('Failed to revoke share token', { error: String(err) });
    } finally {
      setIsRevoking(false);
    }
  }, [activeRide, userId, t, clearShared]);

  // Safety sheet state
  const [safetySheetVisible, setSafetySheetVisible] = useState(false);

  // U2.3: Slide-up entrance animation for driver card
  const slideUpAnim = useRef(new Animated.Value(100)).current;

  useEffect(() => {
    if (rideWithDriver?.driver_name) {
      slideUpAnim.setValue(100);
      Animated.spring(slideUpAnim, {
        toValue: 0,
        useNativeDriver: true,
        tension: 50,
        friction: 8,
      }).start();
    }
  }, [rideWithDriver?.driver_name, slideUpAnim]);

  // UBER-2.2: Emotional cancel context based on ride status.
  // Cancelling no longer charges money — a late cancel lowers the
  // rider's visible rating instead, so the contextual note now warns
  // about reputation rather than a CUP fee.
  const cancelContext = useMemo(() => {
    if (!activeRide) return { emotion: '', fee: '' };
    const willPenalize = !!ratingImpact?.rating_penalized;
    const note = willPenalize
      ? `· ${t('ride.cancel_rating_short', { defaultValue: 'baja tu calificación' })}`
      : '';
    if (activeRide.status === 'driver_en_route') return {
      emotion: t('ride.driver_coming', { defaultValue: 'Tu conductor ya viene en camino' }),
      fee: note,
    };
    if (activeRide.status === 'arrived_at_pickup') return {
      emotion: t('ride.driver_waiting', { defaultValue: 'Tu conductor te está esperando' }),
      fee: note,
    };
    return { emotion: '', fee: '' };
  }, [activeRide?.status, ratingImpact, t]);

  if (!activeRide) return null;

  // Bug fix: render ONLY the map picker when active. Mounting it as an
  // overlay on top of RideActiveView would put two Mapbox MapViews on
  // screen at once — on Android they fight for gestures and the picker
  // freezes (the same trap index.tsx documents for its 'selecting' step).
  if (mapPickerVisible) {
    return (
      <ConfirmLocationScreen
        mode="dropoff"
        initialLocation={activeRide.dropoff_location}
        onConfirm={(address, location) => {
          setMapPickerVisible(false);
          handleAddStop(address, location);
        }}
        onClose={() => setMapPickerVisible(false)}
      />
    );
  }

  const canCancel =
    activeRide.status === 'accepted' ||
    activeRide.status === 'driver_en_route' ||
    activeRide.status === 'arrived_at_pickup' ||
    activeRide.status === 'in_progress';

  const handleCall = () => {
    if (rideWithDriver?.driver_phone) {
      Linking.openURL(`tel:${rideWithDriver.driver_phone}`);
    }
  };

  const handleSOS = () => {
    triggerHaptic('heavy');
    Alert.alert(
      t('ride.sos_title'),
      t(activeRide.requester_rides_along === false ? 'guest_ride.sos_body' : 'ride.sos_body'),
      [
        { text: t('ride.sos_cancel'), style: 'cancel' },
        {
          text: t('ride.sos_call_emergency'),
          style: 'destructive',
          onPress: async () => {
            if (userId) {
              // Tres acciones SOS en paralelo:
              //   1. createSOSReport      → registra el incidente en DB
              //   2. broadcastEmergency   → SMS automático a trusted
              //                              contacts con auto_share o is_emergency
              //                              (vía edge function)
              //   3. Linking.openURL(tel) → línea cubana 106 (policía)
              // Antes solo se hacían (1) y (3) — los contactos de
              // confianza nunca recibían alerta automática (BUG-273
              // en safety roadmap). Ahora ambos lados (mobile + web)
              // disparan la misma cascada.
              incidentService.createSOSReport({
                ride_id: activeRide.id,
                reported_by: userId,
                // against_user_id is an FK to users(id). activeRide.driver_id is the
                // driver_profiles.id (NOT a users.id), which caused an FK violation
                // that failed the entire SOS insert ("SOS report failed"). Use the
                // driver's USER id.
                against_user_id: rideWithDriver?.driver_user_id ?? undefined,
                description: 'SOS activado por pasajero durante viaje',
              }).catch((err) => {
                logger.error('SOS report failed', { error: String(err) });
                Toast.show({ type: 'emergency', text1: t('errors.sos_report_failed', { ns: 'common' }) });
              });

              // Broadcast a trusted contacts en paralelo. Best-effort:
              // si falla NO bloquea la llamada al 106 — el botón rojo
              // siempre llama a emergencias incluso si el SMS broadcast
              // falla por red.
              // driverPosition = GPS vivo del vehículo (polled); el pickup es
              // solo fallback — un SOS a mitad de viaje debe apuntar a donde
              // está el vehículo, no a donde empezó.
              // Sin ninguna de las dos no se manda posición (nunca 0,0): el SMS
              // dice que no se conoce.
              const at =
                usablePosition(driverPosition?.latitude, driverPosition?.longitude) ??
                usablePosition(activeRide.pickup_location?.latitude, activeRide.pickup_location?.longitude);
              if (activeRide.requester_rides_along !== false) void trustedContactService.broadcastEmergency({
                rideId: activeRide.id,
                latitude: at?.latitude ?? null,
                longitude: at?.longitude ?? null,
                driverName: rideWithDriver?.driver_name ?? null,
                vehiclePlate: rideWithDriver?.vehicle_plate ?? null,
                riderName: userFullName,
              }).then((res) => {
                if (res.contacts_notified > 0) {
                  Toast.show({
                    type: 'success',
                    text1: t('ride.sos_contacts_notified', {
                      count: res.contacts_notified,
                    }),
                  });
                } else {
                  // SF-02: contacts_notified===0 used to show NOTHING — the rider
                  // believed their contacts were alerted when they weren't. The
                  // emergency path must say so, so they fall back to calling 106.
                  Toast.show({
                    type: 'emergency',
                    text1: t('ride.sos_contacts_not_reached', {
                      defaultValue: 'No pudimos avisar a tus contactos. Llama al 106.',
                    }),
                  });
                }
              }).catch((err) => {
                logger.error('SOS broadcast failed', { error: String(err) });
                // SF-02: even on a thrown error, warn the rider their contacts
                // were NOT reached (the tel:106 fallback still runs below).
                Toast.show({
                  type: 'emergency',
                  text1: t('ride.sos_contacts_not_reached', {
                    defaultValue: 'No pudimos avisar a tus contactos. Llama al 106.',
                  }),
                });
              });
            }
            Linking.openURL('tel:106');
          },
        },
      ],
    );
  };

  const handleCancelPress = async () => {
    if (!userId) return;
    cancelRideId.current = activeRide.id;
    cancelExpectation.current = { status: activeRide.status, driver_id: activeRide.driver_id,
      driver_redispatch_at: activeRide.driver_redispatch_at ?? null };
    triggerHaptic('light');
    setPreviewLoading(true);
    try {
      // Project the rating impact of cancelling now. Returns a grace default
      // only when the RPC is genuinely absent; a transient error yields null
      // (unknown) so the sheet shows "couldn't compute" instead of "no penalty".
      const impact = activeRide
        ? await rideService.previewCancellationImpact(activeRide.id)
        : null;
      setRatingImpact(impact);
    } catch {
      setRatingImpact(null);
    } finally {
      setPreviewLoading(false);
      setCancelSheetVisible(true);
    }
  };

  const handleCancelConfirm = (reason: string) => {
    setCancelSheetVisible(false);
    void cancelRide(reason, cancelExpectation.current, cancelRideId.current);
  };

  // The cancel sheet's safety action (TG-114). iOS does not show a modal while
  // another one is still sliding out, so the safety sheet opens once the
  // cancel sheet's slide (about 300 ms) is over.
  const handleSafetyFromCancel = () => {
    setCancelSheetVisible(false);
    setTimeout(() => setSafetySheetVisible(true), 350);
  };

  // Delivery OTP (cargo rides). isCargoActive gates the OTP card so it shows
  // only while the package is in flight, not after completion/cancel.
  const isCargoActive = activeRide.ride_mode === 'cargo'
    && ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'].includes(activeRide.status);

  const handleCopyOtp = async () => {
    if (!deliveryDetails?.delivery_otp) return;
    await Clipboard.setStringAsync(deliveryDetails.delivery_otp);
    Toast.show({ type: 'success', text1: t('delivery.otp_copied', { defaultValue: 'Código copiado' }) });
    triggerHaptic('light');
  };

  // Share the tracking link + 4-digit code in one message (WhatsApp/SMS) so
  // the recipient has everything to follow the ride and unlock drop-off.
  const handleShareDeliveryOtp = async () => {
    if (!activeRide.share_token || !deliveryDetails?.delivery_otp) return;
    const trackUrl = buildShareUrl(activeRide.share_token);
    const message = t('delivery.otp_share_message', {
      defaultValue: 'TriciGo: te envío un paquete. Sigue el viaje aquí: {{url}}\n\nCódigo para recibirlo: {{otp}}',
      url: trackUrl,
      otp: deliveryDetails.delivery_otp,
    });
    try {
      // The message carries the tracking link, so it marks the ride as shared
      // like "Compartir viaje" (cross-review fix-qa-round6-v2, R1-01).
      await shareRideLink(activeRide.id, { message }, shareDeps);
      triggerHaptic('light');
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : '';
      if (reason !== 'User did not share') {
        Toast.show({ type: 'error', text1: t('ride.share_failed') });
      }
    }
  };

  const statusMessage: Record<string, string> = {
    accepted: t('ride.driver_assigned'),
    driver_en_route: t('ride.driver_arriving'),
    arrived_at_pickup: t('ride.driver_arrived'),
    in_progress: t(rideCopyKey('ride.in_progress', isDelivery)),
    arrived_at_destination: t(destinationArrivalTitleKey(isDelivery, farFromPin), { defaultValue: "You've arrived" }),
  };
  const arrivalBodyKey = destinationArrivalBodyKey(isDelivery, farFromPin);

  return (
    <View className="flex-1 pt-4">
      {/* Floating SOS button (4.1) — always visible during active ride */}
      <Pressable
        onPress={handleSOS}
        style={{
          position: 'absolute',
          top: insets.top + 12,
          right: 16,
          width: 56,
          height: 56,
          borderRadius: 28,
          backgroundColor: '#DC2626',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 50,
          elevation: 8,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.3,
          shadowRadius: 4,
        }}
        accessibilityRole="button"
        accessibilityLabel={t('ride.sos_activate', { defaultValue: '¿Activar SOS?' })}
      >
        <Text style={{ color: 'white', fontWeight: 'bold', fontSize: 16 }}>SOS</Text>
      </Pressable>

      {/* BUG-246: driver-GPS-unavailable consent modal. Driver reported
          their GPS as broken; rider decides whether to continue without
          GPS validation OR cancel the ride without penalty. */}
      {(activeRide as any).driver_gps_status === 'unavailable' && (
        <View style={{
          marginHorizontal: 16,
          marginTop: 12,
          marginBottom: 8,
          padding: 16,
          borderRadius: 16,
          backgroundColor: isDark ? 'rgba(239,68,68,0.12)' : '#FEF2F2',
          borderWidth: 1,
          borderColor: '#EF4444',
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
            <Ionicons name="warning" size={20} color="#EF4444" />
            <Text variant="body" style={{ fontWeight: '700', marginLeft: 8 }}>
              {t('ride.driver_no_gps_title', { defaultValue: 'Conductor sin GPS' })}
            </Text>
          </View>
          <Text variant="caption" color="secondary" className="mb-3">
            {t('ride.driver_no_gps_body', {
              driverName: rideWithDriver?.driver_name ?? t('ride.your_driver', { defaultValue: 'Tu conductor' }),
            })}
          </Text>
          <Text variant="caption" color="tertiary" className="mb-3">
            {t('ride.driver_no_gps_options', {
              defaultValue: 'Puedes continuar igual y coordinar por chat/llamada, o cancelar el viaje sin cargo.',
            })}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button
              title={t('ride.driver_no_gps_continue', { defaultValue: 'Continuar igual' })}
              size="md"
              onPress={async () => {
                if (!activeRide.id) return;
                try {
                  await rideService.riderRespondToGpsUnavailable(activeRide.id, true);
                  Toast.show({
                    type: 'success',
                    text1: t('ride.driver_no_gps_continued', { defaultValue: 'Confirmado' }),
                    text2: t('ride.driver_no_gps_continued_hint', { defaultValue: 'Coordina con el conductor por chat' }),
                  });
                } catch (err) {
                  Toast.show({ type: 'error', text1: t('ride.driver_no_gps_failed', { defaultValue: 'No se pudo confirmar' }) });
                }
              }}
              style={{ flex: 1 }}
            />
            <Button
              title={t('ride.driver_no_gps_cancel', { defaultValue: 'Cancelar viaje' })}
              variant="outline"
              size="md"
              onPress={async () => {
                if (!activeRide.id) return;
                try {
                  await rideService.riderRespondToGpsUnavailable(activeRide.id, false);
                  Toast.show({
                    type: 'info',
                    text1: t('ride.driver_no_gps_canceled', { defaultValue: 'Viaje cancelado sin cargo' }),
                  });
                } catch (err) {
                  Toast.show({ type: 'error', text1: t('ride.driver_no_gps_cancel_failed', { defaultValue: 'No se pudo cancelar' }) });
                }
              }}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      )}

      {/* BUG-244: rider confirmation modal. Driver tried to advance ride
          but GPS placed them >100m from pickup/dropoff. We let the rider
          visually confirm "yes I see them" to bypass the GPS gate. */}
      {(activeRide as any).gps_override_requested_at && !(activeRide as any).gps_override_confirmed_at && (activeRide as any).driver_gps_status !== 'unavailable' && (
        <View style={{
          marginHorizontal: 16,
          marginTop: 12,
          marginBottom: 8,
          padding: 16,
          borderRadius: 16,
          backgroundColor: isDark ? 'rgba(255,77,0,0.12)' : '#FFF5F0',
          borderWidth: 1,
          borderColor: '#FF4D00',
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
            <Ionicons name="navigate-circle" size={20} color="#FF4D00" />
            <Text variant="body" style={{ fontWeight: '700', marginLeft: 8 }}>
              {t('ride.gps_check_title', { defaultValue: '¿Tu conductor está aquí?' })}
            </Text>
          </View>
          <Text variant="caption" color="secondary" className="mb-3">
            {activeRide.requester_rides_along === false ? t('guest_ride.confirm_arrival') : t('ride.gps_check_body', {
              driverName: rideWithDriver?.driver_name ?? t('ride.your_driver', { defaultValue: 'Tu conductor' }),
              distance: (activeRide as any).gps_check_distance_m ?? '?',
            })}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button
              title={activeRide.requester_rides_along === false ? t('guest_ride.arrival_yes') : t('ride.gps_check_yes', { defaultValue: 'Sí, lo veo' })}
              size="md"
              onPress={async () => {
                if (!activeRide.id) return;
                try {
                  await rideService.riderConfirmDriverArrival(activeRide.id);
                  Toast.show({ type: 'success', text1: t('ride.gps_check_thanks', { defaultValue: 'Gracias, confirmado' }) });
                  // BUG-287 fix A — the RPC just flips a column; without a
                  // local refresh the modal stays open until the next 3 s
                  // poll catches the change. Refetch immediately and write
                  // to the store so the modal closes the instant the user
                  // taps the button.
                  if (userId) {
                    try {
                      const fresh = await rideService.getRideById(activeRide.id, userId);
                      if (fresh) useRideStore.getState().updateRideFromRealtime(fresh);
                    } catch { /* polling will catch up within 3 s */ }
                  }
                } catch (err) {
                  Toast.show({ type: 'error', text1: t('ride.gps_check_failed', { defaultValue: 'No se pudo confirmar' }) });
                }
              }}
              style={{ flex: 1 }}
            />
            <Button
              title={activeRide.requester_rides_along === false ? t('guest_ride.arrival_no') : t('ride.gps_check_no', { defaultValue: 'No lo veo' })}
              variant="outline"
              size="md"
              onPress={() => {
                Toast.show({
                  type: 'info',
                  text1: t('ride.gps_check_dismissed', { defaultValue: 'Le pedimos que se acerque más' }),
                });
              }}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      )}

      {/* Live map with route polyline */}
      <View style={{ position: 'relative' }}>
        <RideMapView
          bottomOverlay={proximityAlert.showPickupBanner || proximityAlert.showDropoffBanner ? PROXIMITY_BANNER_HEIGHT : 0}
          pickupLocation={activeRide.pickup_location}
          dropoffLocation={activeRide.dropoff_location}
          driverLocation={driverPosition}
          driverHeading={driverPosition?.heading ?? null}
          driverMarkerOpacity={driverPosState.isCached ? 0.6 : 1}
          // Only while the driver is still coming to you. Once the trip is
          // under way you ARE in that vehicle, and a bubble over it saying
          // "arrives in 12 min" is nonsense — which is why the ETA card
          // below hides itself in the same states.
          driverEtaMinutes={tripProgress.isActive ? null : shownEtaMinutes}
          // The share of the drawn line behind the driver, not of the trip:
          // the live line starts at the driver (#1390 review).
          routeProgress={tripProgress.isActive ? tripProgress.routeTravelledFraction : null}
          routeCoordinates={routeCoordinates}
          driverToPickupRoute={driverToPickupRoute}
          waypointLocations={visibleWaypointPoints}
          waypointNumbers={waypointNumbers}
          waypointStatuses={waypointStatuses}
          // BUG-267 v3: drive the Uber-style follow camera based on ride
          // status. RideMapView centers on the driver with state-specific
          // zoom/pitch/heading-up while activeRide.status is in
          // {accepted, driver_en_route, arrived_at_pickup, in_progress}.
          rideStatus={activeRide.status}
          // BUG-232: derive vehicleType from the ride's service_type so the
          // driver marker renders the correct vehicle icon (almendrón for
          // auto, triciclo, etc.) instead of the generic blue dot fallback.
          // TG-66: the Moto Deportiva gets its own marker (moto + glow).
          vehicleType={serviceMarkerType(activeRide.service_type)}
          height={mapHeight}
          show3dBuildings={mapDetail}
        />
        {!driverPosition && (
          <View
            className="absolute inset-0 items-center justify-center bg-neutral-100/80 dark:bg-neutral-900/80"
            style={{ borderRadius: 12 }}
          >
            {positionTimeoutReached ? (
              <Text variant="caption" color="secondary" className="mt-2 px-4 text-center">
                {t('errors.waiting_driver_location', { ns: 'common', defaultValue: 'Esperando ubicación del conductor...' })}
              </Text>
            ) : (
              <>
                <ActivityIndicator size="small" color={isDark ? '#FB923C' : '#F97316'} />
                <Text variant="caption" color="secondary" className="mt-2">
                  {t('ride.loading_map')}
                </Text>
              </>
            )}
          </View>
        )}
        {/* Proximity banners: on the map's bottom edge, clear of SOS and of the driver (TG-150). */}
        {proximityAlert.showPickupBanner && (
          <ProximityBanner
            type="pickup"
            driverName={rideWithDriver?.driver_name}
            serviceType={activeRide.service_type}
            etaMinutes={shownEtaMinutes}
            onDismiss={proximityAlert.dismissPickupBanner}
          />
        )}
        {proximityAlert.showDropoffBanner && (
          <ProximityBanner
            type="dropoff"
            isDelivery={isDelivery}
            etaMinutes={shownEtaMinutes}
            onDismiss={proximityAlert.dismissDropoffBanner}
          />
        )}
      </View>
      {/* Bug B — fixed action bar: Mensaje · Llamar · Seguridad.
           Sits between the map and the scrolling panel so it's always
           visible. Gated only on the active ride (NOT rideWithDriver),
           so the rider always has a prominent chat entry point. */}
      <TripActionBar
        unreadCount={unreadChatCount}
        callEnabled={!!rideWithDriver?.driver_phone}
        onChat={() => {
          markChatRead();
          router.push(`/chat/${activeRide.id}`);
        }}
        onCall={handleCall}
        onSafety={() => setSafetySheetVisible(true)}
      />
      {/* BUG-230: from here down, content scrolls inside its own
           ScrollView so the map above keeps full pan/zoom gestures.
           Outer Screen has scroll disabled for the 'active' flow. */}
      <ScrollView
        style={{ flex: 1 }}
        // The screen no longer reserves the home indicator (TG-71): the list
        // runs to the bottom edge and ends with that inset plus a margin.
        contentContainerStyle={{ paddingBottom: rideFlowContentEndPadding(insets.bottom) }}
        // TG-71: the status title stays pinned under the action bar instead of
        // sliding under it; the rest of the panel scrolls beneath the title.
        stickyHeaderIndices={[STATUS_TITLE_CHILD_INDEX]}
        keyboardShouldPersistTaps="handled"
      >
      {/* Child 0: everything above the status title, in one View so the
          title's index never moves when a banner comes or goes. */}
      <View>
      {/* 00697: first thing under the action bar, where the floating SOS button can't cover it. */}
      {finishRequestKey && isFinishAwaitingRider(activeRide) && !answeredFinishRequests.has(finishRequestKey) && (
        <RideFinishConfirmCard
          key={finishRequestKey}
          rideId={activeRide.id}
          driverName={rideWithDriver?.driver_name ?? t('ride.your_driver', { defaultValue: 'Tu conductor' })}
          fareText={riderExpectedFareText(activeRide)}
          cashIfUnanswered={finishCashFallbackApplies(activeRide)}
          isDark={isDark}
          onAnswered={() => {
            // Hide this exact request before the fetch, even while the poll still has stale data.
            setAnsweredFinishRequests((previous) => new Set([...previous, finishRequestKey]));
            const refresh = async () => {
              try {
                // Unlike getActiveRide, this also returns a ride that has just completed.
                const fresh = await rideService.getRideWithDriver(activeRide.id);
                if (fresh) {
                  const store = useRideStore.getState();
                  if (store.activeRide?.id !== fresh.id) return;
                  store.updateRideFromRealtime(fresh);
                  store.setRideWithDriver(fresh);
                }
              } catch {
                // The ride watcher retries if this best-effort refresh fails.
              }
            };
            void refresh();
          }}
        />
      )}

      {/* TG-109: how much and how the rider pays, at the top in every state. */}
      <RidePaymentLine ride={activeRide} splits={splits} />

      {/* Live-tracking state — UX: three overlapping banners (stale,
           last-seen, not-moving) used to cluster vertically with mixed
           messaging. Riders couldn't tell if any one of them was the
           "real" problem. Collapse to a single banner with priority:
             1. stuck       — highest urgency ("not moving 5+ min")
             2. stale       — position feed lagging
             3. cached-ok   — subtle "última actualización" when source
                              flipped to cache but freshness is fine
           so only one status message is ever visible and they compose
           into a clear hierarchy. */}
      {(() => {
        if (driverNotMoving) {
          return (
            <View
              className="flex-row items-center justify-center mx-4 mt-2 px-3 py-2 rounded-lg"
              style={{ backgroundColor: isDark ? '#92400E' : '#FEF3C7' }}
            >
              <Ionicons name="alert-circle-outline" size={16} color={isDark ? '#FDE68A' : '#92400E'} />
              <Text variant="caption" className="ml-1 font-semibold" style={{ color: isDark ? '#FDE68A' : '#92400E' }}>
                {t('ride.driver_not_moving', { defaultValue: 'Tu conductor no se ha movido en 5 minutos' })}
              </Text>
            </View>
          );
        }
        if (positionIsStale) {
          return (
            <View
              className="flex-row items-center justify-center mt-2 mx-4 px-3 py-2 rounded-lg"
              style={{ backgroundColor: isDark ? '#92400E' : '#FEF3C7' }}
            >
              <Ionicons name="warning-outline" size={16} color={isDark ? '#FDE68A' : '#92400E'} />
              <Text variant="caption" className="ml-1 font-semibold" style={{ color: isDark ? '#FDE68A' : '#92400E' }}>
                {t('ride.position_stale', { defaultValue: 'Posición desactualizada' })}
              </Text>
            </View>
          );
        }
        // Read by the phone under a minute ago when this renders: past that, the stale banner above takes over.
        if (driverPosState.isCached && driverPosState.cachedAt) {
          return (
            <View className="items-center mt-1">
              <Text variant="caption" color="secondary" className="opacity-60">
                {t('ride.last_seen', { defaultValue: 'Visto hace un momento' })}
              </Text>
            </View>
          );
        }
        return null;
      })()}

      <View className="h-3" />

      {/* BUG-236 (client): compact status stepper. Same redesign as the
          driver app. 5 small dots + only the CURRENT step label below. */}
      <View style={{
        backgroundColor: isDark ? 'rgba(255,77,0,0.08)' : 'rgba(255,77,0,0.06)',
        borderRadius: 12,
        paddingVertical: 10,
        paddingHorizontal: 12,
        marginBottom: 16,
      }}>
        <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center', marginBottom: 6 }}>
          {RIDE_STEPS.map((step, idx) => {
            const currentIdx = RIDE_STEPS.findIndex((s) => s.key === activeRide.status);
            const isPast = idx < currentIdx;
            const isCurrent = idx === currentIdx;
            return (
              <View
                key={step.key}
                style={{
                  width: isCurrent ? 24 : 8,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: isCurrent
                    ? '#FF4D00'
                    : isPast
                      ? (isDark ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.4)')
                      : (isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)'),
                }}
              />
            );
          })}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 6 }}>
          <Text variant="bodySmall" style={{ fontWeight: '600' }}>
            {RIDE_STEPS.find((s) => s.key === activeRide.status)?.label ?? activeRide.status}
          </Text>
          <Text variant="caption" color="tertiary">
            · {RIDE_STEPS.findIndex((s) => s.key === activeRide.status) + 1}/{RIDE_STEPS.length}
          </Text>
        </View>
      </View>

      {/* Enhanced arrival animation (Phase 6) */}
      {activeRide.status === 'arrived_at_pickup' && !arrivalCardDismissed && (
        <>
          <ConfettiOverlay />
          <ArrivalCard
            driverName={rideWithDriver?.driver_name ?? ''}
            driverAvatarUrl={rideWithDriver?.driver_avatar_url}
            vehiclePlate={rideWithDriver?.vehicle_plate}
            vehicleDescription={
              [rideWithDriver?.vehicle_color, rideWithDriver?.vehicle_make, rideWithDriver?.vehicle_model]
                .filter(Boolean)
                .join(' ')
            }
            onDismiss={() => setArrivalCardDismissed(true)}
          />
        </>
      )}

      </View>

      {/* Status message — child 1, the sticky header. Opaque, so what scrolls
          under it is hidden instead of showing through. */}
      <View
        testID="ride-status-title"
        style={{ backgroundColor: isDark ? cubanDark.bg.paper : cubanLight.bg.paper }}
      >
      <Text
        variant="h4"
        className="text-center mb-3"
        accessibilityLiveRegion="assertive"
        accessibilityRole="alert"
      >
        {statusMessage[activeRide.status] ?? activeRide.status}
      </Text>
      {arrivalBodyKey && (
        <Text variant="bodySmall" color="secondary" className="text-center mb-3 px-4" testID="arrived-far-body">
          {t(arrivalBodyKey)}
        </Text>
      )}
      </View>

      {nextStop && (
        <Card variant="outlined" padding="md" className="mb-4">
          <Text variant="body" testID="next-stop-name">
            {t('ride.next_stop_name', { name: shownAddress(nextStop.address) })}
          </Text>
          {/* Measured from the driver's position, so hidden while it is stale (the trip
              estimates do the same with #1505, TG-107). The stop name stays, and so does
              "less than a minute" once the server says the driver reached the stop. */}
          {nextStopMinutes != null && (!positionIsStale || nextStop.arrived_at) && (
            <Text variant="caption" color="secondary" testID="next-stop-eta">
              {nextStopMinutes < 1
                ? t('ride.next_stop_less_than_minute')
                : t('ride.next_stop_eta', { minutes: nextStopMinutes })}
            </Text>
          )}
        </Card>
      )}

      {/* Trip Progress Bar — shown during in_progress and arrived_at_destination. Not after
          an arrival marked away from the pin: "100 %" and "0.0 km restantes" were false (TG-107). */}
      {tripProgress.isActive && !farFromPin && (
        <View className="mb-4">
          <TripProgressBar
            progressPercent={tripProgress.progressPercent}
            distanceRemainingKm={tripProgress.distanceRemainingKm ?? ''}
            etaMinutes={positionIsStale ? null : tripProgress.etaMinutes}
            arrivalTime={positionIsStale ? null : tripProgress.arrivalTime}
            isCalculating={isCalculating}
            distanceLabel={tripProgress.distanceRemainingKm != null
              ? t('ride.trip_progress_remaining', { distance: tripProgress.distanceRemainingKm, defaultValue: '{{distance}} km restantes' })
              : t('ride.eta_calculating')}
            etaLabel={tripProgress.etaMinutes != null && !positionIsStale
              ? (tripProgress.etaMinutes === 0
                ? t('ride.arriving', { defaultValue: 'Llegando' })
                : t('ride.trip_progress_eta', { minutes: tripProgress.etaMinutes, defaultValue: 'Quedan ~{{minutes}} min' }))
              : undefined}
            arrivalLabel={tripProgress.arrivalTime != null && !positionIsStale ? t(rideCopyKey('ride.trip_progress_arrival', isDelivery), { time: tripProgress.arrivalTime, defaultValue: 'Llegas ~{{time}}' }) : undefined}
            stopsLabel={activeRide.status === 'in_progress' && pendingWaypointPoints.length > 0
              ? t('ride.trip_progress_stops_included', { count: pendingWaypointPoints.length })
              : undefined}
          />
        </View>
      )}

      {/* ETA Badge — pre-pickup statuses (accepted, driver_en_route, arrived_at_pickup) */}
      {!tripProgress.isActive && shownEtaMinutes !== null && (
        <View className="items-center mb-4">
          <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
            <ETABadge
              label={
                activeRide.status === 'arrived_at_pickup'
                  ? t('ride.eta_driver_arrived')
                  : activeRide.status === 'driver_en_route' && driverPosition && activeRide.pickup_location
                    ? t('ride.distance_eta_clock', {
                        distance: displayDistanceKm !== null ? displayDistanceKm.toFixed(1) : (haversineDistance(driverPosition, activeRide.pickup_location) / 1000).toFixed(1),
                        eta: shownEtaMinutes,
                        time: formatArrivalTime(shownEtaMinutes),
                      })
                    : t('ride.eta_driver_arriving', { minutes: shownEtaMinutes })
              }
              isCalculating={isCalculating}
              urgent={shownEtaMinutes > 0 && shownEtaMinutes <= 3}
              /* variant defaults to 'auto' — follows the OS theme so the
                 pill stays readable on dark mode (was a cream pill with
                 near-invisible text under the status stepper). */
            />
          </Animated.View>
        </View>
      )}

      {/* Destination arrival banner */}
      {showDestinationBanner && (
        <ArrivalBanner
          type="destination_arrival"
          isDelivery={isDelivery}
          farFromPin={farFromPin}
          onDismiss={() => setShowDestinationBanner(false)}
        />
      )}

      {/* Driver info — tappable to open profile */}
      {rideWithDriver?.driver_name && (
        <Animated.View className="mb-4" style={{ shadowColor: '#000', shadowOffset: { width: 0, height: -2 }, shadowOpacity: 0.1, shadowRadius: 8, elevation: 5, transform: [{ translateY: slideUpAnim }] }}>
          <Pressable
            onPress={() => rideWithDriver.driver_user_id && router.push(`/driver-profile/${rideWithDriver.driver_user_id}?rideId=${rideWithDriver.id}`)}
            accessibilityRole="button"
            accessibilityLabel={t('ride.view_driver_profile', { defaultValue: 'Ver perfil del conductor' })}
          >
          <DriverCard
            driverName={rideWithDriver.driver_name}
            driverAvatarUrl={rideWithDriver.driver_avatar_url}
            // TG-107: the stars and rides count stay in view during the ride; they
            // only appeared after "Ver más" and on the end-of-ride screen.
            driverRating={rideWithDriver.driver_rating}
            driverTotalRides={rideWithDriver.driver_total_rides}
            vehicleMake={rideWithDriver.vehicle_make}
            vehicleModel={rideWithDriver.vehicle_model}
            vehicleColor={rideWithDriver.vehicle_color}
            vehiclePlate={rideWithDriver.vehicle_plate}
            vehiclePhotoUrl={rideWithDriver.vehicle_photo_url}
            vehicleYear={driverExpanded ? rideWithDriver.vehicle_year : null}
            ridesText={t('ride.driver_rides_count', { count: rideWithDriver.driver_total_rides ?? 0 })}
            plateLabel={t('ride.plate_label')}
          />
          </Pressable>
          {/* I4.1: See more / See less toggle — min 44px touch target */}
          <Pressable
            onPress={() => {
              // UX: match the receipt-actions expander from R2 — a light
              // haptic on every tap confirms the toggle landed even when
              // the content shift is subtle (adding a single "year" row).
              triggerHaptic('light');
              setDriverExpanded(!driverExpanded);
            }}
            style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center' }}
            accessibilityRole="button"
          >
            <Text variant="caption" color="accent" className="text-center">
              {driverExpanded ? t('ride.see_less') : t('ride.see_more')}
            </Text>
          </Pressable>
        </Animated.View>
      )}

      {/* Share trip button */}
      <Pressable
        onPress={handleShareTrip}
        disabled={isSharing}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          paddingVertical: 12,
          paddingHorizontal: 16,
          marginHorizontal: 16,
          marginBottom: 12,
          borderRadius: 12,
          backgroundColor: isDark ? 'rgba(59,130,246,0.1)' : 'rgba(59,130,246,0.08)',
          opacity: isSharing ? 0.6 : 1,
        }}
        accessibilityRole="button"
        accessibilityLabel={t(rideCopyKey('ride.share_trip', isDelivery))}
      >
        <Ionicons name="share-outline" size={18} color={isDark ? '#93C5FD' : '#3B82F6'} />
        <Text style={{
          color: isDark ? '#93C5FD' : '#3B82F6',
          fontSize: 14,
          fontWeight: '600',
          marginLeft: 8,
        }}>
          {t(rideCopyKey('ride.share_trip', isDelivery))}
        </Text>
      </Pressable>

      {/* Shared trip indicator + stop sharing */}
      {tripShared && (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 8, gap: 12 }}>
          <Text style={{
            color: isDark ? '#9CA3AF' : '#6B7280',
            fontSize: 12,
          }}>
            <Ionicons name="link-outline" size={12} /> {t('ride.trip_shared')}
          </Text>
          <Pressable
            onPress={handleRevokeShare}
            disabled={isRevoking}
            style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}
            accessibilityRole="button"
            accessibilityLabel={t('ride.stop_sharing', { defaultValue: 'Dejar de compartir' })}
          >
            <Text style={{
              color: isDark ? '#FCA5A5' : '#EF4444',
              fontSize: 12,
              fontWeight: '600',
            }}>
              {isRevoking ? '...' : t('ride.stop_sharing', { defaultValue: 'Dejar de compartir' })}
            </Text>
          </Pressable>
        </View>
      )}

      {/* Route info — pickup + dropoff (paradas abajo en el nuevo StopsList) */}
      <Card variant="outlined" padding="md" className="mb-4">
        <RouteSummary
          pickupAddress={shownAddress(activeRide.pickup_address)}
          dropoffAddress={shownAddress(activeRide.dropoff_address)}
          pickupLabel={t('ride.pickup')}
          dropoffLabel={t('ride.dropoff')}
        />
      </Card>

      {/* TG-107: what goes and to whom, for the whole delivery. The recipient used to show
          only inside the code card below, and the package never. */}
      {isCargoActive && deliveryDetails && (deliveryDetails.package_description?.trim() || deliveryDetails.recipient_name?.trim()) && (
        <Card variant="outlined" padding="md" className="mb-4" testID="delivery-package-card">
          <View className="flex-row items-center mb-2">
            <Ionicons name="cube-outline" size={18} color="#FF4D00" />
            <Text variant="label" className="ml-2">
              {t('delivery_trip.package_card_title', { defaultValue: 'Tu envío' })}
            </Text>
          </View>
          {deliveryDetails.package_description?.trim() ? (
            <View className="flex-row justify-between" style={{ gap: 12 }}>
              <Text variant="caption" color="secondary">
                {t('delivery_trip.package', { defaultValue: 'Paquete' })}
              </Text>
              <Text variant="caption" className="font-semibold" style={{ flexShrink: 1, textAlign: 'right' }} numberOfLines={2}>
                {deliveryDetails.package_description.trim()}
              </Text>
            </View>
          ) : null}
          {deliveryDetails.recipient_name?.trim() ? (
            <View className="flex-row justify-between mt-1" style={{ gap: 12 }}>
              <Text variant="caption" color="secondary">
                {t('delivery.recipient', { defaultValue: 'Destinatario' })}
              </Text>
              <Text variant="caption" className="font-semibold" style={{ flexShrink: 1, textAlign: 'right' }} numberOfLines={1}>
                {deliveryDetails.recipient_name.trim()}
              </Text>
            </View>
          ) : null}
        </Card>
      )}

      {/* Delivery OTP — cargo rides: the customer shares this 4-digit code
          with the recipient; the driver asks for it at drop-off. Mirrors
          app/ride/[id].tsx so the code is reachable from the active view too. */}
      {isCargoActive && deliveryDetails?.delivery_otp && (
        <Card variant="elevated" padding="lg" className="mb-4">
          <View className="flex-row items-center mb-2">
            <Ionicons name="cube" size={18} color="#FF4D00" />
            <Text variant="label" className="ml-2">
              {t('delivery.share_with_recipient', { defaultValue: 'Comparte con el destinatario' })}
            </Text>
          </View>
          <Text variant="caption" color="secondary" className="mb-2">
            {t('delivery.otp_helper', {
              defaultValue: 'El conductor pedirá este código al destinatario para confirmar la entrega.',
            })}
          </Text>
          <Pressable
            onPress={handleCopyOtp}
            className="rounded-lg py-4 mb-3 items-center"
            style={{ backgroundColor: isDark ? 'rgba(255,77,0,0.12)' : 'rgba(255,77,0,0.08)' }}
            accessibilityRole="button"
            accessibilityLabel={t('delivery.otp_copy', { defaultValue: 'Copiar código' })}
          >
            <Text variant="h1" color="accent" className="font-bold" style={{ letterSpacing: 8 }}>
              {deliveryDetails.delivery_otp}
            </Text>
            <Text variant="caption" color="secondary" className="mt-1">
              {t('delivery.tap_to_copy', { defaultValue: 'Toca para copiar' })}
            </Text>
          </Pressable>
          {activeRide.share_token && (
            <Button
              title={t('delivery.share_link_and_otp', { defaultValue: 'Compartir enlace y código' })}
              onPress={handleShareDeliveryOtp}
              size="lg"
              fullWidth
            />
          )}
        </Card>
      )}

      {/* Lista de paradas — Cuban Modern, no emojis. */}
      {waypoints.length > 0 && (
        <View className="mb-4">
          <StopsList
            mode={isDark ? 'dark' : 'light'}
            stops={waypoints.map((wp) => ({
              id: wp.id,
              sort_order: wp.sort_order,
              address: shownAddress(wp.address),
              arrived_at: wp.arrived_at,
              departed_at: wp.departed_at,
            }))}
            /* Durante in_progress, el backend bloquea eliminar paradas
             * que ya fueron visitadas. El filtrado adicional lo hace
             * el propio StopsList internamente (solo muestra × en
             * stops sin arrived_at ni departed_at). */
          />
        </View>
      )}

      {/* Add stop button (only during active trip, max 3 stops) */}
      {activeRide.status === 'in_progress' && waypoints.length < 3 && (
        <View className="mb-4">
          <Button
            title={t('ride.add_stop', { defaultValue: 'Agregar parada' })}
            variant="outline"
            size="md"
            fullWidth
            onPress={() => setAddStopVisible(true)}
          />
        </View>
      )}

      {/* Fare.
          BUG-293 (Round 3): cash and corporate rides settle in CUP, only
          payment_method='tricicoin' actually denominates in TRC. The
          previous version used formatTRC() universally and fell back to
          estimated_fare_cup when estimated_fare_trc was null — so the user
          saw "1,440 TRC" on a ride they paid 1,440 CUP for. Replicates the
          pattern already in RideCompleteView (lines ~209-212). */}
      {(() => {
        const showTrc = activeRide.payment_method === 'tricicoin';
        // What the rider will pay: the discount (promo, apology coupon,
        // shared ride) taken off, as the booking screen showed it, with the
        // pre-discount fare struck through next to it.
        const fareTrc = riderExpectedFareTrc(activeRide);
        const fareDisplay =
          showTrc && fareTrc != null
            ? formatTRC(fareTrc)
            : formatCUP(riderExpectedFareCup(activeRide));
        const fareOriginalDisplay = (activeRide.discount_amount_cup ?? 0) > 0
          ? (showTrc && activeRide.estimated_fare_trc != null
              ? formatTRC(activeRide.estimated_fare_trc)
              : formatCUP(activeRide.estimated_fare_cup ?? 0))
          : null;
        return (
          <View
            className="flex-row justify-between items-center mb-6 px-2"
            accessible={true}
            accessibilityLabel={t('a11y.fare_amount', { ns: 'common', amount: fareDisplay })}
          >
            <Text variant="bodySmall" color="secondary">{t('ride.estimated_fare')}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
              {fareOriginalDisplay ? (
                <Text variant="caption" color="tertiary" style={{ textDecorationLine: 'line-through' }}>
                  {fareOriginalDisplay}
                </Text>
              ) : null}
              <Text variant="h4" color="accent">{fareDisplay}</Text>
            </View>
          </View>
        );
      })()}

      {/* Dividir tarifa (QA R9-01). Until 2026-11 it lived only in the
          booking review, which nothing shows since a298a627, so no screen
          offered it. It belongs here: the invite needs the ride. The button
          shows on a TriciCoin ride before pickup (canInviteToSplit): the
          split_insert policy refuses invites once the trip starts, and
          createSplitInvite refuses any other payment method. Once the trip
          starts the invitees and the shares stay on screen, without it. */}
      {(() => {
        const canInvite = canInviteToSplit(activeRide);
        if (!canInvite && splits.length === 0) return null;
        const fareTrc = riderExpectedFareTrc(activeRide) ?? riderExpectedFareCup(activeRide);
        const hasSplits = splits.length > 0;
        const headerLabel = hasSplits
          ? t('ride.split_with_count', {
              count: splits.length,
              defaultValue: 'Dividido con {{count}} personas',
            })
          : t('ride.split_fare', { defaultValue: 'Dividir tarifa' });
        const header = (
          <>
            <Ionicons
              name="people-outline"
              size={20}
              color={hasSplits ? colors.brand.orange : isDark ? darkColors.text.secondary : colors.neutral[500]}
            />
            <Text variant="body" color={hasSplits ? 'accent' : 'secondary'} className="ml-3 flex-1">
              {headerLabel}
            </Text>
            {canInvite && (
              <Ionicons
                name="chevron-forward"
                size={16}
                color={isDark ? darkColors.text.secondary : colors.neutral[400]}
              />
            )}
          </>
        );
        return (
          <Card variant="outlined" padding="md" className="mb-4">
            {canInvite ? (
              <Pressable
                className="flex-row items-center"
                onPress={() => setSplitSheetVisible(true)}
                accessibilityRole="button"
                accessibilityLabel={headerLabel}
              >
                {header}
              </Pressable>
            ) : (
              <View className="flex-row items-center">{header}</View>
            )}
            {hasSplits && (
              <View className="mt-3">
                <View className="flex-row justify-between items-center py-1">
                  <Text variant="bodySmall">
                    {t('ride.split_estimated_share')}
                  </Text>
                  <Text variant="bodySmall" className="font-bold">
                    {formatCUP(requesterShareTrc(fareTrc, splits.filter(isChargedSplit)))}
                  </Text>
                </View>
                {/* TG-109: the server charges only accepted invites; a pending part stays the rider's. */}
                {splits.some((split) => !isChargedSplit(split)) && (
                  <Text variant="caption" color="secondary" className="mb-1">
                    {t('ride.split_pending_note')}
                  </Text>
                )}
                {splits.map((split) => (
                  <View
                    key={split.id}
                    className="flex-row justify-between items-center py-1 border-t border-neutral-100 dark:border-neutral-800"
                  >
                    <View className="flex-1 mr-2">
                      <Text variant="bodySmall" numberOfLines={1}>
                        {split.user_name || formatPhoneForDisplay(split.user_phone) || '...'}
                      </Text>
                      <Text variant="caption" color={split.accepted_at ? 'accent' : 'secondary'}>
                        {split.accepted_at
                          ? t('ride.split_accepted', { defaultValue: 'Aceptado' })
                          : t('ride.split_pending', { defaultValue: 'Pendiente' })}
                      </Text>
                    </View>
                    <Text variant="bodySmall" className="font-bold">
                      ~{formatCUP(splitAmountTrc(fareTrc, split.share_pct))}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </Card>
        );
      })()}

      {/* Cancel button */}
      {canCancel && (
        <>
          <Button
            title={t(rideCopyKey('ride.cancel_ride', isDelivery))}
            variant="outline"
            size="lg"
            fullWidth
            onPress={handleCancelPress}
            loading={previewLoading}
          />
          {/* UBER-2.2: Emotional cancel context */}
          {cancelContext.emotion !== '' && (
            <View className="px-4 mt-2">
              <Text variant="caption" color="secondary" className="text-center">
                {cancelContext.emotion} {cancelContext.fee}
              </Text>
            </View>
          )}
        </>
      )}

      </ScrollView>
      {/* End of BUG-230 ScrollView. BottomSheets below render as overlays
           outside the scroll container. */}

      {/* Add-stop sheet — a SINGLE BottomSheet that swaps between the search
          step and the confirm step off `pendingStop`. Keeping one Modal
          mounted (instead of closing one and opening another in the same tick)
          avoids the present-while-dismissing race that made the confirm step
          flicker or fail to appear. */}
      <BottomSheet
        visible={addStopVisible || !!pendingStop}
        onClose={() => { setAddStopVisible(false); setPendingStop(null); }}
      >
        {pendingStop ? (
          /* Confirm step — fare delta preview */
          <View>
            <Text variant="h4" className="mb-2">
              {t('ride.confirm_stop_title', { defaultValue: '¿Agregar esta parada?' })}
            </Text>
            <Text variant="body" color="secondary" className="mb-4" numberOfLines={2}>
              {shownAddress(pendingStop.address)}
            </Text>

            {pendingStop.estimateFailed ? (
              <View className="bg-surface-elev rounded-2xl p-4 mb-4">
                <Text variant="caption" color="secondary" className="text-center">
                  {t('ride.stop_estimate_unavailable', {
                    defaultValue: 'No pudimos calcular ahora cuánto cuesta la parada. Si la agregas, su costo se suma a la tarifa del viaje.',
                  })}
                </Text>
              </View>
            ) : (
            <>
            <View className="bg-surface-elev rounded-2xl p-4 mb-4">
              <View className="flex-row justify-between items-center mb-2">
                <Text variant="caption" color="secondary">
                  {t('ride.extra_distance', { defaultValue: 'Distancia adicional' })}
                </Text>
                {/* Bugfix: Text doesn't support a `weight` prop. Use
                    a className with Tailwind font-weight utilities so
                    the bold renders instead of being silently dropped. */}
                <Text variant="body" className="font-semibold">
                  +{pendingStop.extraDistanceKm.toFixed(1)} km
                </Text>
              </View>
              <View className="flex-row justify-between items-center">
                <Text variant="caption" color="secondary">
                  {t('ride.extra_fare', { defaultValue: 'Tarifa adicional estimada' })}
                </Text>
                <Text variant="body" className="font-bold text-primary-600">
                  {/* The surcharge is in CUP; a ride paid with TriciCoin shows it
                      in TRC like the fare line above (1 TRC = 1 CUP), so the two
                      add up on screen (QA R8-09). */}
                  +{activeRide?.payment_method === 'tricicoin'
                    ? formatTRC(pendingStop.extraFareCup)
                    : formatCUP(pendingStop.extraFareCup)}
                </Text>
              </View>
            </View>

            <Text variant="caption" color="secondary" className="mb-4 text-center">
              {t('ride.confirm_stop_note', {
                defaultValue: 'Este monto se suma a la tarifa del viaje.',
              })}
            </Text>
            </>
            )}

            {/* Each Button sits in a flex-1 View rather than relying on Button's
                fullWidth (= w-full), so the two buttons share the row and never
                overflow on a 320px screen. */}
            <View className="flex-row gap-3">
              <View className="flex-1">
                <Button
                  title={t('common.cancel', { defaultValue: 'Cancelar' })}
                  variant="outline"
                  size="md"
                  onPress={() => setPendingStop(null)}
                  disabled={addingStop}
                  fullWidth
                />
              </View>
              <View className="flex-1">
                <Button
                  title={t('ride.confirm_add_stop', { defaultValue: 'Confirmar parada' })}
                  variant="primary"
                  size="md"
                  onPress={confirmAddStop}
                  loading={addingStop}
                  fullWidth
                />
              </View>
            </View>
          </View>
        ) : (
          /* Search step — address lookup */
          <>
            <Text variant="h4" className="mb-3">
              {t('ride.add_stop', { defaultValue: 'Agregar parada' })}
            </Text>
            <AddressSearchInput
              autoFocus
              placeholder={t('ride.search_address', { defaultValue: 'Buscar dirección...' })}
              onSelect={handleAddStop}
              onPickOnMap={() => { setAddStopVisible(false); setMapPickerVisible(true); }}
            />
            {estimatingStop && (
              <View className="flex-row items-center justify-center mt-3">
                <ActivityIndicator size="small" />
                <Text variant="caption" color="secondary" className="ml-2">
                  {t('ride.estimating_stop', { defaultValue: 'Calculando costo adicional...' })}
                </Text>
              </View>
            )}
          </>
        )}
      </BottomSheet>

      <FareSplitSheet
        // Closes by itself once the trip starts: the server refuses new invites.
        visible={splitSheetVisible && canInviteToSplit(activeRide)}
        onClose={() => setSplitSheetVisible(false)}
        rideId={activeRide.id}
        estimatedFareTrc={riderExpectedFareTrc(activeRide) ?? riderExpectedFareCup(activeRide)}
      />

      {/* Cancel ride bottom sheet */}
      <CancelRideSheet
        visible={cancelSheetVisible}
        onClose={() => setCancelSheetVisible(false)}
        onConfirm={handleCancelConfirm}
        isLoading={isLoading}
        ratingImpact={ratingImpact}
        previewLoading={previewLoading}
        rideStatus={activeRide?.status ?? null}
        driverName={rideWithDriver?.driver_name ?? null}
        onSafety={handleSafetyFromCancel}
      />

      {/* Safety bottom sheet. driverId is used ONLY for incident_reports.against_user_id
          (FK -> users.id), so we pass the driver's USER id (rideWithDriver.driver_user_id),
          NOT activeRide.driver_id which is the driver_profiles.id and breaks the FK. */}
      <SafetySheet
        visible={safetySheetVisible}
        onClose={() => setSafetySheetVisible(false)}
        rideId={activeRide.id}
        guestRide={activeRide.requester_rides_along === false}
        driverId={rideWithDriver?.driver_user_id ?? null}
        userId={userId!}
        driverPhone={rideWithDriver?.driver_phone ?? null}
        riderName={userFullName}
        driverName={rideWithDriver?.driver_name ?? null}
        vehiclePlate={rideWithDriver?.vehicle_plate ?? null}
        onTripShared={markTripShared}
        latitude={driverPosition?.latitude ?? activeRide.pickup_location?.latitude ?? 0}
        longitude={driverPosition?.longitude ?? activeRide.pickup_location?.longitude ?? 0}
      />
    </View>
  );
}
