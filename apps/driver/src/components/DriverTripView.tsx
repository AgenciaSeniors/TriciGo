/**
 * DriverTripView — orchestrator (PR-B Midnight Ember tokens landed).
 *
 * The 1549-LOC monolith was split in PR-A into focused subcomponents
 * under `apps/driver/src/components/trip/` plus three hooks under
 * `apps/driver/src/hooks/`. PR-B replaces every inline hex literal,
 * `<Card forceDark>` legacy and `bg-[#1a1a2e]` Tailwind class with
 * `midnightEmber.*` tokens — the same system already adopted by
 * IncomingRideCard (PR #90) and HomeBottomSheet (PR #91).
 *
 * Key collapses applied here:
 *   - The main action uses brand orange throughout the trip, and the green
 *     of «Cobrando…» while it charges. The stepper keeps its phase colors.
 *   - The stepper stays on the map surface. The active dot and label
 *     show the trip's position.
 *   - Inline banners (no-show, arriving-at-waypoint, scheduled,
 *     chained) all migrate to the semantic state tokens.
 *
 * Microcopy unification + redundancy trim land in PR-C.
 */
import { useCommissionRate } from '@/hooks/useCommissionRate';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useRideCloseState } from '@/hooks/useRideCloseState';
import { TripActionFeedback } from './trip/TripActionFeedback';
import React, { useEffect, useRef, useCallback, useState } from 'react';
import { AppState, View, Pressable, Linking, Alert, Platform, Modal, useWindowDimensions, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';
import { ScrollView } from 'react-native-gesture-handler';
import {
  cubaTimeZone,
  formatDistance,
  triggerHaptic,
  haversineDistance,
  isCargoRide,
  isSamePoint,
  legMinutes,
  navigationLegFor,
  shouldOfferFinishRide,
  FINISH_RIDE_RADIUS_M,
  waitStartsAt,
  logger,
  usablePosition,
} from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import {
  incidentService,
  deliveryService,
  rideService,
  trustedContactService,
  getSupabaseClient,
  serverNowMs,
} from '@tricigo/api';
import Toast from 'react-native-toast-message';
import type { DeliveryDetails } from '@tricigo/api';
import type { CancellationReasonCode, DriverCancellationExpectation } from '@tricigo/types';
import { useDriverRideStore } from '@/stores/ride.store';
import { requestTripSync, useDriverRideActions } from '@/hooks/useDriverRide';
import { useFinishRide } from '@/hooks/useFinishRide';
import { FinishRideBanner } from './trip/FinishRideBanner';
import { FinishRideSheet } from './trip/FinishRideSheet';
import { DriverPaymentLine } from './trip/DriverPaymentLine';
import { CancelTripSheet } from './trip/CancelTripSheet';
import { ParcelCard } from './trip/ParcelCard';
import { ParcelReportSheet } from './trip/ParcelReportSheet';
import { useParcel } from '@/hooks/useParcel';
import { NO_SHOW_WAIT_MINUTES, noShowButtonVisible } from '@/utils/cancelConsequence';
import { useRoutePolyline } from '@/hooks/useRoutePolyline';
import { useLiveDriverRoute } from '@/hooks/useLiveDriverRoute';
import { useRiderLocation } from '@/hooks/useRiderLocation';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useDriverStore } from '@/stores/driver.store';
import { useResponsive } from '@tricigo/ui/hooks/useResponsive';
import { useDriverETA } from '@/hooks/useDriverETA';
import { useDestinationArrival } from '@/hooks/useDestinationArrival';
// Round 5: ETABadge integrated into the hero block at the top of the sheet
// — the standalone import is no longer needed. The label/urgent logic was
// status-coded inline so dropping the component cleanly removes one nesting
// layer without losing the info.
// import { ETABadge } from '@tricigo/ui/ETABadge';
import { useInAppNavigation } from '@/hooks/useInAppNavigation';
import { useNavRouteStore } from '@/stores/navRoute.store';
import { useVoiceGuidancePref } from '@/hooks/useVoiceGuidancePref';
import { NavigationOverlay } from '@/components/NavigationOverlay';
import { useLocationStore } from '@/stores/location.store';
import { useDriverProximityAlert } from '@/hooks/useDriverProximityAlert';
import { borderRadius, colors, midnightEmber } from '@tricigo/theme';
import { DeliveryPhotoSheet } from './DeliveryPhotoSheet';
import { deliveryProofProgress } from '@/lib/deliveryProof';
import { useTripAutoNavigation } from '@/hooks/useTripAutoNavigation';
import { useNearDropoffPulse } from '@/hooks/useNearDropoffPulse';
import { useWaypointProximity } from '@/hooks/useWaypointProximity';
import { useWaitRules } from '@/hooks/useWaitRules';
import { GpsConsentBanner } from './trip/GpsConsentBanner';
import { TripStepper } from './trip/TripStepper';
import { RouteInfoCard } from './trip/RouteInfoCard';
import { RiderPreferencesChips } from './trip/RiderPreferencesChips';
import { DeliveryDetailsCard } from './trip/DeliveryDetailsCard';
import { RiderInfoCard } from './trip/RiderInfoCard';
import { ridePassengers } from '@/utils/ridePassengers';
import { TripActionToolbar } from './trip/TripActionToolbar';
import { TripBadgesRow } from './trip/TripBadgesRow';
import { TripOffShift } from './trip/TripOffShift';
import { WaitTimer } from './trip/WaitTimer';
import { TripCompleteView } from './trip/TripCompleteView';
import { finishHasAnswer, showFinishBanner, stepButtonLook, stepEmphasis } from '@/utils/tripStep';
import {
  ARRIVAL_PANEL_GAP, STEP_ACTION_H, arrivalPanelMaxHeight, fitsPinnedMoney, tripSheetSnapPoints, tripSheetTopInset, tripSheetMapTopInset,
  WEB_SHEET_HANDLE_H, webTripSheetMax,
} from '@/utils/tripSheet';
import { driverPaymentView } from '@/utils/driverPayment';
import { arrivalWords, arrivalYesTooFar } from '@/utils/destinationConfirmation';
import { TripSheetViewport } from './trip/TripSheetViewport';
import { useTripSheetStore, type TripSheetKind } from '@/stores/tripSheet.store';
import type { RideStatus } from '@tricigo/types';

// ─── Local helpers (kept here because they're tightly coupled to the
// orchestrator's internal model of trip status) ─────────────────────

/**
 * The first finite number among the candidates, else NaN: a position nobody knows yet.
 * Never 0,0, which used to stand in for a stop whose realtime event carried no numbers.
 */
function coordinateOf(...candidates: unknown[]): number {
  for (const c of candidates) if (typeof c === 'number' && Number.isFinite(c)) return c;
  return Number.NaN;
}

function useTripSteps() {
  const { t } = useTranslation('driver');
  return [
    { key: 'accepted', label: t('trip.step_accepted', { defaultValue: 'Aceptado' }) },
    { key: 'driver_en_route', label: t('trip.step_en_route', { defaultValue: 'En camino' }) },
    { key: 'arrived_at_pickup', label: t('trip.step_arrived', { defaultValue: 'Llegué' }) },
    { key: 'in_progress', label: t('trip.step_in_progress', { defaultValue: 'En viaje' }) },
    { key: 'arrived_at_destination', label: t('trip.step_at_destination', { defaultValue: 'En destino' }) },
    { key: 'completed', label: t('trip.step_completed', { defaultValue: 'Listo' }) },
  ];
}

function useActionLabels(): Partial<Record<RideStatus, string>> {
  const { t } = useTranslation('driver');
  // PR-C microcopy: dropped the verbose action labels in favour of a more
  // conversational "compañero de ruta" tone that fits the Cuban brand
  // voice. The verbs stay sentence-case because the buttons themselves
  // already provide the visual emphasis.
  return {
    accepted: t('trip.action_en_route', { defaultValue: 'Voy en camino' }),
    driver_en_route: t('trip.action_arrived', { defaultValue: 'Llegué al pasajero' }),
    arrived_at_pickup: t('trip.action_start', { defaultValue: 'Iniciar viaje' }),
    in_progress: t('trip.action_arrived_destination', { defaultValue: 'Llegué al destino' }),
    arrived_at_destination: t('trip.action_finish', { defaultValue: 'Finalizar viaje' }),
  };
}

/** The money line in the sheet's footer (TG-109): whole, or its main figure when that is what fits. */
type PinnedMoneyPart = 'pinned' | 'pinned-min';
const PINNED_MONEY_PARTS: readonly PinnedMoneyPart[] = ['pinned', 'pinned-min'];

// ─── Map data hook (exported, used by the parent for map rendering) ──

/** Expose trip map data for the parent to render the map behind the sheet */
export function useActiveTripMapData() {
  const activeTrip = useDriverRideStore((s) => s.activeTrip);
  const isPickupPhase = activeTrip?.status === 'accepted' || activeTrip?.status === 'driver_en_route';
  const isOnTripPhase = activeTrip?.status === 'in_progress' || activeTrip?.status === 'arrived_at_destination';
  const riderLocation = useRiderLocation(activeTrip?.id, isPickupPhase && activeTrip?.requester_rides_along !== false);
  const driverLatMap = useLocationStore((s) => s.latitude);
  const driverLngMap = useLocationStore((s) => s.longitude);
  // A position without numbers (or 0,0) is no position: haversineDistance answers 0 to it.
  const driverLocationMap = usablePosition(driverLatMap, driverLngMap);

  // 00341: subscribe to passenger-added waypoints so the polyline +
  // StopMarkers update in real-time as the rider edits the route. Initial
  // fetch is reconciled with subscription via a Set merge (same pattern as
  // DriverTripView component's own subscription). Without this, the driver
  // map kept showing the straight pickup→dropoff polyline and ignored stops.
  const [mapWaypoints, setMapWaypoints] = useState<GeoPoint[]>([]);
  const [mapWaypointStatuses, setMapWaypointStatuses] = useState<
    Array<'pending' | 'current' | 'completed'>
  >([]);
  useEffect(() => {
    if (!activeTrip?.id) {
      setMapWaypoints([]);
      setMapWaypointStatuses([]);
      return;
    }
    let cancelled = false;
    // Every event reads the list again, and the reads can answer out of order: only the
    // newest one counts. An older read answering late showed a finished stop as the
    // current one again (TG-78 cross-review).
    let latestRead = 0;
    const refresh = (list: Array<{
      latitude: number;
      longitude: number;
      arrived_at?: string | null;
      departed_at?: string | null;
      sort_order: number;
    }>) => {
      if (cancelled) return;
      const sorted = [...list].sort((a, b) => a.sort_order - b.sort_order);
      setMapWaypoints(sorted.map((w) => ({ latitude: w.latitude, longitude: w.longitude })));
      // Status mapping: the next not-departed waypoint is "current",
      // earlier ones are "completed", later ones are "pending". This
      // mirrors how the client app pulses the next stop on its map.
      const nextIdx = sorted.findIndex((w) => !w.departed_at);
      setMapWaypointStatuses(sorted.map((w, idx) => {
        if (w.departed_at) return 'completed';
        if (idx === nextIdx) return 'current';
        return 'pending';
      }));
    };

    const reload = () => {
      const read = ++latestRead;
      rideService.getRideWaypoints(activeTrip.id).then((wps) => {
        if (read !== latestRead) return;
        // A stop without a readable position waits for one; it is never drawn at 0,0.
        const flat = (wps as any[]).map((w: any) => ({
          latitude: coordinateOf(w.latitude, w.location?.latitude),
          longitude: coordinateOf(w.longitude, w.location?.longitude),
          arrived_at: w.arrived_at ?? null,
          departed_at: w.departed_at ?? null,
          sort_order: w.sort_order ?? 0,
        })).filter((w) => Number.isFinite(w.latitude) && Number.isFinite(w.longitude));
        refresh(flat);
      }).catch(() => { /* silent — empty waypoints is fine */ });
    };

    reload();

    // Realtime: re-pull when the passenger adds a stop or the driver
    // arrives/departs one, so the map polyline + StopMarkers update live.
    // (The one-shot fetch above used to leave the map stale.) Distinct 'map'
    // channel suffix so it doesn't collide with the trip sheet's own waypoint
    // subscription on the same ride.
    const channel = rideService.subscribeToWaypoints(activeTrip.id, reload, reload, 'map');

    return () => {
      cancelled = true;
      const supabase = getSupabaseClient();
      supabase.removeChannel(channel);
    };
  }, [activeTrip?.id]);

  // BUG-283 — live route from driver to current target (pickup during
  // pickup phase, dropoff during the trip). Refetches on >50 m deviation
  // with a 5 s min interval, so when the driver takes a parallel street
  // the polyline catches up within seconds. Replaces the old combo of
  // `useRoutePolyline(driverLocation, target)` + `useRoutePolyline(pickup,
  // dropoff)` fallback —
  // that combo refetched on every GPS sample (cache-busting itself) or
  // stayed glued to the original line, depending on OSRM rate-limit.
  //
  // Fallback to the static pickup→dropoff polyline only used to fill the
  // initial frame before the first live fetch returns, so the user
  // always has SOME context to see.
  const legTo = isPickupPhase
    ? (activeTrip?.pickup_location ?? null)
    : (activeTrip?.dropoff_location ?? null);
  // Pending stops (not yet departed) the driver still has to visit. Passed to
  // the live route so it threads driver → stops → dropoff during the trip
  // instead of pointing straight at the dropoff (which ignored the stop).
  const pendingMapWaypoints = mapWaypoints.filter((_, i) => mapWaypointStatuses[i] !== 'completed');
  // While the navigation guides this ride's leg, its route is the line: with two requests the map
  // could go through the tunnel and the voice round it (TG-89).
  const navRoute = useNavRouteStore((s) =>
    s.route && activeTrip && s.route.rideId === activeTrip.id && s.route.leg === navigationLegFor(activeTrip.status) ? s.route : null);
  const liveLegRoute = useLiveDriverRoute(
    driverLocationMap,
    legTo,
    // Also while the navigation's line is the one drawn: turning it off and on asked for a route
    // each time the driver entered and left the guide.
    !!legTo,
    isOnTripPhase ? pendingMapWaypoints : undefined,
    activeTrip?.service_type,
  );
  // 00341: pass waypoints so the full pickup→dropoff polyline includes the
  // detour. The legRoute (driver→nextTarget) is still the primary display,
  // but during in_progress when driver passed pickup, the fallback route
  // must reflect the new waypoints — otherwise the user sees a straight
  // line behind their current position that ignores the stops.
  const fullRoute = useRoutePolyline(
    activeTrip?.pickup_location ?? null,
    activeTrip?.dropoff_location ?? null,
    mapWaypoints.length > 0 ? mapWaypoints : undefined,
    activeTrip?.service_type,
  );
  // Prefer the live driver→leg polyline once it has at least one road
  // segment (≥ 4 points). Until OSRM responds the first time, fall back
  // to the full pickup→dropoff line so the map isn't blank.
  const routeCoordinates =
    liveLegRoute && liveLegRoute.length >= 4 ? liveLegRoute : fullRoute;

  // BUG-218 (UX): markers visible at all phases EXCEPT when driver is so
  // close to pickup that they share the same pixel on screen. In that case
  // the auto icon already conveys "I'm at the pickup", and showing the
  // green pickup circle on top would just hide the auto.
  void isOnTripPhase;
  const pickupAt = usablePosition(activeTrip?.pickup_location?.latitude, activeTrip?.pickup_location?.longitude);
  const driverNearPickup =
    !!driverLocationMap &&
    !!pickupAt &&
    haversineDistance(driverLocationMap, pickupAt) < 30; // meters

  return {
    pickupLocation: driverNearPickup ? null : (activeTrip?.pickup_location ?? null),
    dropoffLocation: activeTrip?.dropoff_location ?? null,
    riderLocation: isPickupPhase ? riderLocation : null,
    routeCoordinates: navRoute?.coordinates ?? routeCoordinates,
    // 00341: expose to the parent wrapper so RideMapView can render
    // numbered StopMarker components for each passenger-added stop.
    waypointLocations: mapWaypoints,
    waypointStatuses: mapWaypointStatuses,
  };
}

// The wait row has its own timer. An unchanged trip snapshot does not cause
// the parent to render again at the no-show deadline.
function NoShowAction({ status, start, onPress }: {
  status: string;
  start: string | null | undefined;
  onPress: () => void;
}) {
  const { t } = useTranslation('driver');
  const [, wake] = useState(0);
  useEffect(() => {
    if (status !== 'arrived_at_pickup' || !start) return;
    const deadline = Date.parse(start) + NO_SHOW_WAIT_MINUTES * 60_000;
    if (!Number.isFinite(deadline)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      const remaining = deadline - serverNowMs();
      if (remaining > 0) timer = setTimeout(recheck, Math.min(remaining, 2_147_483_647));
    };
    function recheck() {
      wake(n => n + 1);
      schedule();
    }
    // The deadline can pass between render and effect installation.
    recheck();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') recheck();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [status, start]);

  if (!noShowButtonVisible(status, start, serverNowMs())) return null;
  return (
    <Pressable
      style={{
        backgroundColor: midnightEmber.state.warning,
        borderRadius: midnightEmber.radius.card,
        paddingVertical: 14,
        paddingHorizontal: 24,
        marginHorizontal: 16,
        marginBottom: 8,
        minHeight: 48,
        alignItems: 'center',
        justifyContent: 'center',
      }}
      onPress={() => {
        if (noShowButtonVisible(status, start, serverNowMs())) onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={`${t('trip.passenger_no_show')} — ${t('trip.cancel_no_show')}`}
    >
      <Text
        variant="body"
        style={{ color: midnightEmber.map.text.onAccent, fontWeight: '700' }}
      >
        {t('trip.passenger_no_show')} — {t('trip.cancel_no_show')}
      </Text>
    </Pressable>
  );
}

// ─── Main component ──────────────────────────────────────────────────

/**
 * On the web the panel keeps the Mapbox logo's strip clear: `webScreenHeight` is the screen it is
 * in, and `webTopCover` where the floating header ends, both measured (TG8-C3-06).
 */
export function DriverTripView({ webScreenHeight, webTopCover }: { webScreenHeight?: number | null; webTopCover?: number | null } = {}) {
  const { t } = useTranslation('driver');
  // useResponsive carried `isTablet` in the original component but the
  // value was never read; keep the hook call to preserve its
  // subscription side-effects verbatim.
  useResponsive();
  const activeTrip = useDriverRideStore((s) => s.activeTrip);
  const driverProfile = useDriverStore((s) => s.profile);
  const finishRide = useFinishRide();
  const reachable = useOnlineStatus();
  const closeState = useRideCloseState();
  const closeBlocked = closeState.busy || !!closeState.marker;
  const [finishFromCancel, setFinishFromCancel] = useState(false);
  const { advanceStatus, cancelTrip, isAdvancing, farPinPrompt, dismissFarPinPrompt } = useDriverRideActions();
  // TG-160: the wait for the passenger's confirmation, and the audited destination arrival.
  const destinationArrival = useDestinationArrival();

  // The same rate as the offer the driver just saw, and null until it is read (TG-109).
  const commissionRate = useCommissionRate();

  // ── Subscribe to rider's real-time location during pickup phase ──
  // The hook's internal effect keeps the realtime channel alive while
  // the trip view is mounted; the returned location is also fetched
  // independently by `useActiveTripMapData` for the parent's map.
  const isPickupPhase = activeTrip?.status === 'accepted' || activeTrip?.status === 'driver_en_route';
  useRiderLocation(activeTrip?.id, isPickupPhase && activeTrip?.requester_rides_along !== false);

  // ── Local waypoint state (subscribe + initial fetch) ──
  type LocalWaypoint = {
    id: string;
    address: string;
    sort_order: number;
    latitude: number;
    longitude: number;
    arrived_at?: string | null;
    departed_at?: string | null;
  };
  const [waypoints, setWaypoints] = useState<LocalWaypoint[]>([]);
  const [waypointLoading, setWaypointLoading] = useState<string | null>(null);

  // ── Cargo / delivery state ──
  const isDeliveryRide = activeTrip?.ride_mode === 'cargo';
  const passengers = activeTrip ? ridePassengers(activeTrip) : null;
  // TG-172: the read of the saved proof is pending, failed or ready, and belongs
  // to one ride. Until it is ready for the ride on screen, a missing photo or
  // code is unknown, not absent: asking for it again re-uploaded a photo or spent
  // one of the recipient code's tries. A result for another ride counts as pending.
  const [detailsRead, setDetailsRead] = useState<{
    rideId: string;
    status: 'pending' | 'failed' | 'ready';
    details: DeliveryDetails | null;
  } | null>(null);
  const [detailsAttempt, setDetailsAttempt] = useState(0);
  const currentRead = detailsRead && detailsRead.rideId === activeTrip?.id ? detailsRead : null;
  const detailsStatus = currentRead?.status ?? 'pending';
  const deliveryDetails = currentRead?.details ?? null;
  // Uploads this screen made, kept per ride so they never count for the next one.
  const [pickupUploadedFor, setPickupUploadedFor] = useState<string | null>(null);
  const [deliveryUploadedFor, setDeliveryUploadedFor] = useState<string | null>(null);
  // What the server row already has counts too: after an app restart the local
  // flags start false, and the photos and the recipient's code were asked for again.
  const proof = deliveryProofProgress(deliveryDetails, {
    pickupUploaded: !!activeTrip?.id && pickupUploadedFor === activeTrip.id,
    deliveryUploaded: !!activeTrip?.id && deliveryUploadedFor === activeTrip.id,
  });
  const proofKnown = detailsStatus === 'ready';
  const pickupProofUnknown =
    isDeliveryRide && activeTrip?.status === 'arrived_at_pickup' && !proof.pickupDone && !proofKnown;
  const deliveryProofUnknown =
    isDeliveryRide && activeTrip?.status === 'in_progress' && !proof.deliveryDone && !proofKnown;
  const needsPickupPhoto =
    isDeliveryRide && activeTrip?.status === 'arrived_at_pickup' && !proof.pickupDone && proofKnown;
  const needsDeliveryPhoto =
    isDeliveryRide && activeTrip?.status === 'in_progress' && !proof.deliveryDone && proofKnown;

  // ── Misc ──
  const lastAdvancePressRef = useRef(0);

  // ── Driver location ──
  const driverLat = useLocationStore((s) => s.latitude);
  const driverLng = useLocationStore((s) => s.longitude);
  // A GPS fix without numbers (or 0,0) is no position. haversineDistance answers 0 to it:
  // as a position it put the driver at the pin and closed the far-pin sheet (TG-78
  // cross-review), and reached the stop's automatic arrival and the navigation.
  const driverLocation = usablePosition(driverLat, driverLng);

  // ── In-app navigation (with TTS voice guidance toggle) ──
  const [voiceGuidanceEnabled, setVoiceGuidanceEnabled] = useVoiceGuidancePref();
  const inAppNav = useInAppNavigation(driverLocation, voiceGuidanceEnabled, activeTrip?.service_type);

  // The map behind the sheet draws the route of the navigation (TG-89).
  const guidedLeg = activeTrip && inAppNav.isNavigating && !inAppNav.isStale ? inAppNav.leg : null;
  useEffect(() => {
    const coordinates = inAppNav.routeCoordinates.map(([latitude, longitude]) => ({ latitude, longitude }));
    if (!activeTrip?.id || !guidedLeg || coordinates.length < 2) return;
    useNavRouteStore.getState().setRoute({ rideId: activeTrip.id, leg: guidedLeg, coordinates });
    return () => useNavRouteStore.getState().setRoute(null);
  }, [activeTrip?.id, guidedLeg, inAppNav.routeCoordinates]);

  // ── Driver proximity haptic alert ──
  useDriverProximityAlert(
    activeTrip?.pickup_location ?? null,
    activeTrip?.status ?? null,
  );

  // ── Phase 3: Camera follow-mode ──
  // The local `followMode` state was driven from inAppNav.isNavigating in
  // the original implementation but never read anywhere — preserved
  // verbatim because removing it would change the render-trigger model
  // for any code that still relies on this component re-rendering when
  // navigation state flips.
  const [, setFollowMode] = useState(false);
  useEffect(() => {
    setFollowMode(inAppNav.isNavigating);
  }, [inAppNav.isNavigating]);

  // ── Fetch delivery details for cargo rides ──
  useEffect(() => {
    if (!isDeliveryRide || !activeTrip?.id) return;
    const rideId = activeTrip.id;
    // A late answer (an earlier attempt, a previous ride, after unmount) is dropped.
    let live = true;
    setDetailsRead({ rideId, status: 'pending', details: null });
    deliveryService.getDeliveryDetails(rideId)
      // A null row keeps today's behaviour: the normal proof flow starts and the
      // server still checks each proof.
      .then((details) => { if (live) setDetailsRead({ rideId, status: 'ready', details }); })
      .catch((err) => {
        console.error(
          '[DriverTripView] Failed to load delivery details',
          err instanceof Error ? err.message : 'unknown',
        );
        if (live) setDetailsRead({ rideId, status: 'failed', details: null });
      });
    return () => { live = false; };
  }, [isDeliveryRide, activeTrip?.id, detailsAttempt]);

  // ── Subscribe to waypoints first, then fetch (avoids race condition
  //    where a waypoint inserted between fetch and subscribe would be
  //    missed) ──
  // A realtime event carries the stop's position as a PostGIS geography the app cannot
  // read (00139): only the RPC behind getRideWaypoints returns numbers. A stop never gets
  // made-up coordinates — 0,0 stood in, and reached the route and the leg's distance
  // («23992 km», TG-78 dispatch review). An event takes what it carries, keeps the
  // position the stop already had, and the list is read again for the positions.
  //
  // Every event reads the list again, and the reads can answer out of order: only the
  // newest one counts. A stop's visit goes one way (arrived, then departed; 00655 lets
  // each be marked once), so a read or an event that does not have a time this screen
  // already knows is older than it and does not take it away. An older read answering
  // late, or one that started before the driver's tap, brought a finished stop back to
  // the route and to the pinned action (TG-78 cross-review).
  useEffect(() => {
    if (!activeTrip) return;
    const rideId = activeTrip.id;
    let cancelled = false;
    let latestRead = 0;

    const toLocalWaypoint = (w: any, previous?: LocalWaypoint): LocalWaypoint => ({
      id: w.id,
      address: w.address ?? previous?.address ?? '',
      sort_order: w.sort_order ?? previous?.sort_order ?? 0,
      latitude: coordinateOf(w.latitude, w.location?.latitude, previous?.latitude),
      longitude: coordinateOf(w.longitude, w.location?.longitude, previous?.longitude),
      arrived_at: w.arrived_at ?? previous?.arrived_at ?? null,
      departed_at: w.departed_at ?? previous?.departed_at ?? null,
    });

    const reload = () => {
      const read = ++latestRead;
      rideService.getRideWaypoints(rideId)
        .then((wps) => {
          if (cancelled || read !== latestRead) return;
          setWaypoints((prev) => {
            const fetched = (wps as any[]).map((w: any) => toLocalWaypoint(w, prev.find((p) => p.id === w.id)));
            const fetchedIds = new Set(fetched.map((w) => w.id));
            const subscriptionOnly = prev.filter((w) => !fetchedIds.has(w.id));
            return [...fetched, ...subscriptionOnly];
          });
        })
        .catch(() => { /* keep what we have; the next event or ride reads again */ });
    };

    const channel = rideService.subscribeToWaypoints(
      rideId,
      (newWp) => {
        const w = newWp as any;
        setWaypoints((prev) => (prev.some((p) => p.id === w.id) ? prev : [...prev, toLocalWaypoint(w)]));
        Alert.alert('', t('trip.new_stop_added', { defaultValue: 'El pasajero agregó una parada' }));
        reload();
      },
      (updatedWp) => {
        const w = updatedWp as any;
        setWaypoints((prev) => prev.map((wp) => (wp.id === w.id ? toLocalWaypoint(w, wp) : wp)));
        reload();
      },
    );

    reload();

    return () => {
      cancelled = true;
      const supabase = getSupabaseClient();
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTrip?.id]);

  // Next incomplete waypoint (not yet departed)
  const nextWaypoint = waypoints.find((wp) => !wp.departed_at);
  const isAtWaypoint = !!nextWaypoint?.arrived_at && !nextWaypoint?.departed_at;
  // Pending stops (not yet departed), in visit order — threaded into the
  // continuous voice nav so it guides driver → stops → dropoff. A stop whose position
  // is not known yet waits for it (the realtime event has none; the list is re-read).
  const pendingNavWaypoints = waypoints
    .filter((wp) => !wp.departed_at && Number.isFinite(wp.latitude) && Number.isFinite(wp.longitude))
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((wp) => ({ latitude: wp.latitude, longitude: wp.longitude }));

  // ── Auto-navigation (auto-start + continuous trip nav) — extracted to hook ──
  useTripAutoNavigation({
    rideId: activeTrip?.id,
    status: activeTrip?.status,
    pickupLocation: activeTrip?.pickup_location ?? null,
    dropoffLocation: activeTrip?.dropoff_location ?? null,
    pendingWaypoints: pendingNavWaypoints,
    driverLocation,
    inAppNav: {
      isNavigating: inAppNav.isNavigating,
      isLoading: inAppNav.isLoading,
      requested: inAppNav.requested,
      destination: inAppNav.destination,
      leg: inAppNav.leg,
      startNavigation: inAppNav.startNavigation,
      stopNavigation: inAppNav.stopNavigation,
      updateNavWaypoints: inAppNav.updateNavWaypoints,
    },
  });

  const handleArriveAtWaypoint = useCallback(async () => {
    if (!nextWaypoint) return;
    setWaypointLoading(nextWaypoint.id);
    try {
      await rideService.arriveAtWaypoint(nextWaypoint.id);
      setWaypoints((prev) =>
        prev.map((wp) => (wp.id === nextWaypoint.id ? { ...wp, arrived_at: new Date().toISOString() } : wp)),
      );
      triggerHaptic('light');
    } catch {
      Alert.alert('', t('trip.status_update_failed'));
    } finally {
      setWaypointLoading(null);
    }
  }, [nextWaypoint, t]);

  const handleDepartFromWaypoint = useCallback(async () => {
    if (!nextWaypoint) return;
    setWaypointLoading(nextWaypoint.id);
    try {
      await rideService.departFromWaypoint(nextWaypoint.id);
      setWaypoints((prev) =>
        prev.map((wp) => (wp.id === nextWaypoint.id ? { ...wp, departed_at: new Date().toISOString() } : wp)),
      );
      triggerHaptic('light');
    } catch {
      Alert.alert('', t('trip.status_update_failed'));
    } finally {
      setWaypointLoading(null);
    }
  }, [nextWaypoint, t]);

  // ── Waypoint proximity (auto-arrival) — extracted to hook ──
  const { nearWaypoint } = useWaypointProximity({
    rideId: activeTrip?.id,
    status: activeTrip?.status,
    nextWaypoint: nextWaypoint
      ? {
          id: nextWaypoint.id,
          sort_order: nextWaypoint.sort_order,
          latitude: nextWaypoint.latitude,
          longitude: nextWaypoint.longitude,
        }
      : null,
    driverLocation,
    onAutoArrive: handleArriveAtWaypoint,
  });

  // ── Near-dropoff proximity + pulse — extracted to hook ──
  useNearDropoffPulse({
    rideId: activeTrip?.id,
    status: activeTrip?.status,
    dropoffLocation: activeTrip?.dropoff_location,
    driverLocation,
    hasPendingWaypoint: !!nextWaypoint,
  });

  const debouncedAdvanceStatus = useCallback(() => {
    const now = Date.now();
    if (now - lastAdvancePressRef.current < 1000) return;
    lastAdvancePressRef.current = now;
    triggerHaptic('medium');
    advanceStatus();
  }, [advanceStatus]);

  const TRIP_STEPS = useTripSteps();
  const ACTION_LABELS = useActionLabels();
  // TG-78: one measurement of what is left of the current leg, shown the same in
  // the title, the navigation banner and the far-pin sheet. Along the in-app
  // navigation's route when it runs to this leg's point, else a straight-line
  // estimate from the same position.
  const { leg: etaLeg, progress: legProgress } = useDriverETA({
    status: activeTrip?.status ?? null,
    pickupLocation: activeTrip?.pickup_location ?? null,
    dropoffLocation: activeTrip?.dropoff_location ?? null,
    pendingStops: pendingNavWaypoints,
    driverLocation,
    navigation: {
      isNavigating: inAppNav.isNavigating,
      destination: inAppNav.destination,
      leg: inAppNav.leg,
      progress: inAppNav.progress,
    },
  });

  // Passenger identity for the in-ride sheet (name / avatar / rating).
  // Best-effort: getRideWithRider uses the membership-gated RPC
  // get_ride_party_profiles (RLS-safe). If it fails or the rider can't be
  // resolved, riderInfo stays null and the card is simply hidden — no crash,
  // no blocking. Same pattern as TripCompleteView + the chat header.
  const [riderInfo, setRiderInfo] = useState<{
    name: string;
    avatarUrl: string | null;
    rating: number;
    phone: string | null;
  } | null>(null);

  // This used to run exactly once per trip id. A single failed request — a
  // dropped connection at the moment the driver accepts, which is ordinary
  // here — left riderInfo null for the WHOLE trip: the swallowed catch never
  // retried, and a status change does not re-run it because the id is what
  // changed. The driver silently lost the "Llamar al pasajero" button, which
  // is gated on the phone resolving, with no way back short of restarting.
  //
  // Now it can recover: on every status transition (accepted → en route →
  // arrived → in progress) and, via useRefreshOnFocus, whenever the screen
  // regains focus or the app returns to the foreground — which is exactly
  // what happens when the driver comes back from Waze mid-trip.
  //
  // A failure never clobbers data we already hold FOR THIS TRIP: state is only
  // written on success. See CLAUDE.md → "Auditoría de frescura de datos".
  //
  // "For this trip" is load-bearing. Making the fetch retryable dropped the
  // `cancelled` guard the once-per-id version had, and nothing cleared
  // riderInfo when the id changed — so "never clobber on failure" turned into
  // "show the PREVIOUS passenger": accept trip B, its fetch fails, and the card
  // keeps A's name, rating and `tel:` target, wiring the call button to the
  // wrong person. A slow response for A landing after the driver moved to B did
  // the same. Both are worse than the empty card this retry loop replaced.
  //
  // So: the id owns the state. Changing trips clears it (empty card, never
  // someone else's), and a response is only accepted if the id that asked for
  // it is still the current one.
  const activeTripId = activeTrip?.id;
  const activeTripStatus = activeTrip?.status;
  const isGuestTrip = activeTrip?.requester_rides_along === false;
  const guestContactKey = isGuestTrip && activeTripId && driverProfile?.id
    && activeTrip?.driver_id === driverProfile.id && activeTripStatus
    && ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'].includes(activeTripStatus)
    ? [activeTripId, driverProfile.id, activeTripStatus].join('/') : null;
  const [guestPickup, setGuestPickup] = useState<{
    key: string;
    contact: NonNullable<Awaited<ReturnType<typeof rideService.getGuestPickupContact>>>;
  } | null>(null);
  const guestRequest = useRef(0);
  const liveGuestKey = useRef(guestContactKey);
  liveGuestKey.current = guestContactKey;
  const loadGuestPickup = useCallback(async () => {
    const request = ++guestRequest.current;
    setGuestPickup(null);
    if (!guestContactKey || !activeTripId) return;
    const contact = await rideService.getGuestPickupContact(activeTripId).catch(() => null);
    if (contact && request === guestRequest.current && liveGuestKey.current === guestContactKey) {
      setGuestPickup({ key: guestContactKey, contact });
    }
  }, [activeTripId, guestContactKey]);
  useEffect(() => {
    void loadGuestPickup();
    return () => { guestRequest.current++; };
  }, [loadGuestPickup]);
  useRefreshOnFocus(loadGuestPickup);
  const guestContact = guestPickup?.key === guestContactKey ? guestPickup?.contact : null;
  const riderInfoTripIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (riderInfoTripIdRef.current !== activeTripId) {
      riderInfoTripIdRef.current = activeTripId ?? null;
      setRiderInfo(null);
    }
  }, [activeTripId]);

  const loadRiderInfo = useCallback(async () => {
    if (!activeTripId || isGuestTrip) return;
    try {
      const data = await rideService.getRideWithRider(activeTripId);
      if (!data) return;
      // Discard a response whose trip is no longer on screen.
      if (riderInfoTripIdRef.current !== activeTripId) return;
      // The phone comes from its own request (get_ride_contact_info), which answers null when it
      // fails. A null must not erase the phone of this trip already on screen: «Llamar» went away
      // at «Llegué» and during the ride (TG-96 point 11). The riderInfo of another trip is
      // cleared when the trip changes, above.
      setRiderInfo((prev) => ({
        name: data.rider_name ?? 'Pasajero',
        avatarUrl: data.rider_avatar_url ?? null,
        rating: data.rider_rating ?? 5,
        phone: data.rider_phone ?? prev?.phone ?? null,
      }));
    } catch {
      /* keep whatever we already have; focus or the next status change retries */
    }
  }, [activeTripId, isGuestTrip]);

  useEffect(() => { void loadRiderInfo(); }, [loadRiderInfo, activeTripStatus]);
  useRefreshOnFocus(loadRiderInfo);

  // Call the passenger to confirm the pickup. Mirrors the client's
  // RideActiveView.handleCall: direct dial via tel:, gated on the phone
  // resolving (button is only shown when riderInfo.phone is present).
  const handleCallPassenger = useCallback(() => {
    const phone = riderInfo?.phone;
    if (!phone) return;
    Linking.openURL(`tel:${phone}`).catch(() => { /* no dialer available */ });
  }, [riderInfo?.phone]);

  // The active dot keeps the phase palette, including green at the destination.
  const stepperActiveDotColor = (() => {
    switch (activeTrip?.status) {
      case 'accepted': return midnightEmber.accent[500];
      case 'driver_en_route': return midnightEmber.accent[500];
      case 'arrived_at_pickup': return midnightEmber.accent[600];
      case 'in_progress': return midnightEmber.accent[700];
      case 'arrived_at_destination': return midnightEmber.state.success;
      default: return midnightEmber.accent[500];
    }
  })();

  const stepperTint = midnightEmber.map.bg.surface;

  // Cancel requires a STRUCTURED reason (00486). Since 00726 (TG-64) a counted
  // cancellation pauses offers; breakdown / safety / emergency do not, and a
  // no-show only when the server verifies the driver waited at the pickup.
  // NOTE: declared here (above the early returns below) — a hook after an
  // early return violates the rules of hooks and crashes on the render where
  // the component returns early.
  const [cancelReasonVisible, setCancelReasonVisible] = useState(false);
  // The reason the sheet opens on: null for the list, 'no_show' from the no-show button.
  const [cancelInitialReason, setCancelInitialReason] = useState<CancellationReasonCode | null>(null);

  // TG-447: a parcel of the business pilot. Null for every other ride, and while the server does not have
  // the pilot. Once the driver has it nobody cancels: what goes wrong is reported and the shop decides.
  const parcelCase = useParcel(activeTrip);
  const parcel = parcelCase.parcel;
  const hasParcel = !!parcel && parcel.state !== 'to_pickup'
    && (activeTrip?.status === 'in_progress' || activeTrip?.status === 'arrived_at_destination');
  const [parcelReportVisible, setParcelReportVisible] = useState(false);
  const closeParcelReport = useCallback(() => setParcelReportVisible(false), []);

  // The far-pin sheet (00537) answers a «Llegué al destino» the server rejected
  // far from the pin. It closes by itself once that no longer holds: the driver
  // is within the server's arrival radius of the pin, so the next tap goes
  // through, or the ride left in_progress. Closing it this way is not the driver
  // canceling: it does not go through dismissFarPinPrompt, which logs
  // far_pin_override_canceled.
  const farPinOpen = !!farPinPrompt;
  // Both ends have to be known: haversineDistance answers 0 to a missing number.
  const farPinDropoff = usablePosition(activeTrip?.dropoff_location?.latitude, activeTrip?.dropoff_location?.longitude);
  const withinArrivalRadius =
    !!driverLocation &&
    !!farPinDropoff &&
    haversineDistance(driverLocation, farPinDropoff) <= FINISH_RIDE_RADIUS_M;
  useEffect(() => {
    if (!farPinOpen) return;
    if (activeTripStatus !== 'in_progress' || withinArrivalRadius) {
      useDriverRideStore.getState().setFarPinPrompt(null);
    }
  }, [farPinOpen, activeTripStatus, withinArrivalRadius]);

  // The sheet stops under the floating header (TG-96 point 12), and its lowest height still
  // holds the handle and the pinned step action (tripSheetSnapPoints).
  const insets = useSafeAreaInsets();
  const { height: windowH, width: windowW, fontScale } = useWindowDimensions();
  const sheetTopInset = tripSheetTopInset(insets.top);
  const mapSheetTopInset = tripSheetMapTopInset({ windowH, topInset: sheetTopInset });
  // The footer holds the arrival wait above the step action (TG-160): its measured height sizes the
  // lowest snap point, so nothing pinned is cut off with 3-button navigation or larger text.
  const [sheetFooterH, setSheetFooterH] = useState(0);
  // TG-109: the money line is pinned there too, above both: at the destination the driver sees how
  // much to collect without opening the sheet, and the system bar is never over the commission. Its
  // height counts in the three snap points. Where it would leave no room for what scrolls
  // (fitsPinnedMoney) only its main figure is pinned, and if not even that fits it goes back to the
  // content. While a form of the line is mounted its last height holds, whatever the step: React
  // Native sends no onLayout for a box that kept its size. The key is for a form that is not
  // mounted: measured for another step, amount or text size, it counts as not measured (0), so the
  // line is tried in the footer again.
  const moneyKey = [
    activeTrip?.id, activeTripStatus, activeTrip?.payment_method, activeTrip?.estimated_fare_cup,
    activeTrip?.discount_amount_cup, windowW, fontScale,
  ].join('|');
  const [moneyHeights, setMoneyHeights] = useState<{ key: string } & Partial<Record<PinnedMoneyPart, number>>>({ key: '' });
  const mountedMoneyPart = useRef<PinnedMoneyPart | null>(null);
  const [pinnedStepH, setPinnedStepH] = useState(0);
  // The arrival wait never takes the step action's place: past what is left of the room, it scrolls (TG-403).
  const [stepActionH, setStepActionH] = useState(STEP_ACTION_H);
  const [arrivalContentH, setArrivalContentH] = useState(0);
  // TG8-C3-06: on the web the trip panel stops under the measured header and the logo's strip,
  // like its summary, as long as the handle, the pinned action and one row still fit.
  const webTop = Math.max(sheetTopInset, typeof webTopCover === 'number' && Number.isFinite(webTopCover) ? webTopCover : 0);
  const webSheetMax = Platform.OS === 'web'
    ? webTripSheetMax({ screenHeight: webScreenHeight, top: webTop, fixed: WEB_SHEET_HANDLE_H + sheetFooterH })
    : undefined;
  const onWebSheetHeight = (px: number, sheet: TripSheetKind) => {
    if (activeTrip) useTripSheetStore.getState().setPlace(activeTrip.id, { px }, sheet);
  };
  // The wait box's free minutes and cap: the ones the server charges with (TG-96 point 13).
  const waitRules = useWaitRules(activeTrip?.service_type);

  if (!activeTrip) return null;

  // TG-447: a shipment of the pilot keeps its own commission, so the server says what stays. Until it
  // answers, or if it does not say how much, that is not known (undefined) and is left out.
  const moneyRide = { ...activeTrip, driver_share_cup: parcel ? parcel.driver_share_cup ?? undefined : parcelCase.known ? null : undefined };

  // Completed state
  if (activeTrip.status === 'completed') {
    // The summary sheet replaces the trip sheet: it is the one the map measures now (R3).
    return (
      <TripCompleteView
        sheetMeasure={Platform.OS !== 'web'
          ? (topInset) => <TripSheetViewport key={activeTrip.id} rideId={activeTrip.id} topInset={topInset} sheet="complete" />
          : undefined}
        // TG8-08: on the web the summary panel reports its own height, as the trip panel did.
        onWebHeight={(height) => onWebSheetHeight(height, 'complete')}
        webScreenHeight={webScreenHeight}
        webTopCover={webTopCover}
      />
    );
  }

  const canCancel = !hasParcel && (
    activeTrip.status === 'accepted' ||
    activeTrip.status === 'driver_en_route' ||
    activeTrip.status === 'arrived_at_pickup' ||
    activeTrip.status === 'in_progress');
  const canReportParcel = hasParcel && activeTrip.status === 'in_progress' && parcel.state !== 'support' && parcel.state !== 'held';

  const actionLabel = ACTION_LABELS[activeTrip.status];

  // Navigation target, by leg (TG-78): the pickup while heading to the passenger,
  // the destination (through the pending stops) from the pickup on, nothing once
  // the driver marked the arrival at the destination. useTripAutoNavigation stops
  // a navigation toward any other point; until it does, its banner is hidden.
  const navLeg = navigationLegFor(activeTrip.status);
  const navTarget =
    navLeg === 'pickup'
      ? activeTrip.pickup_location
      : navLeg === 'dropoff'
        ? activeTrip.dropoff_location
        : null;
  const showNavBanner =
    inAppNav.isNavigating && inAppNav.leg === navLeg && isSamePoint(inAppNav.destination, navTarget ?? null);

  // The dialog promises "Se registrará un reporte de emergencia". It used to
  // fire `createSOSReport` without awaiting it, behind an empty catch — so an
  // offline or rejected insert vanished while the driver was told the report
  // existed. Worse, when `driverProfile?.user_id` was missing NO report was
  // attempted at all and the copy still promised one.
  //
  // It also never broadcast to trusted contacts, unlike this driver's own
  // safety screen (profile/safety.tsx) and the rider's in-trip SOS — the
  // in-trip button, the one you press while actually in danger, was the
  // degraded path. `incident_reports_notify_sos` does fan out over SMS on a
  // successful insert, but only then; broadcasting explicitly also carries
  // the exact coordinates the trigger cannot know.
  //
  // The phone call is primary and now runs no matter what the reporting does.
  const triggerSOS = () => {
    const reporterId = driverProfile?.user_id;
    if (reporterId) {
      incidentService.createSOSReport({
        ride_id: activeTrip.id,
        reported_by: reporterId,
        against_user_id: activeTrip.customer_id,
        description: 'SOS activado por conductor durante viaje',
      }).catch((err) => {
        logger.error('SOS report failed (driver, in-trip)', { error: String(err) });
        Toast.show({
          type: 'emergency',
          text1: t('trip.sos_report_failed', {
            defaultValue: 'No pudimos registrar el reporte. Llama al 106.',
          }),
        });
      });

      // Without a GPS fix there is no position to send, never 0,0 (the SMS used to link
      // the contacts to the Gulf of Guinea); the SMS then says it is not known.
      const here = usablePosition(driverLocation?.latitude, driverLocation?.longitude);
      trustedContactService.broadcastEmergency({
        rideId: activeTrip.id,
        latitude: here?.latitude ?? null,
        longitude: here?.longitude ?? null,
        riderName: null,
      }).catch((err) => {
        logger.error('SOS broadcast failed (driver, in-trip)', { error: String(err) });
      });
    } else {
      // Nothing to attribute the report to. Say so instead of implying it was filed.
      logger.error('SOS with no driver user_id — report skipped', { ride_id: activeTrip.id });
      Toast.show({
        type: 'emergency',
        text1: t('trip.sos_report_failed', {
          defaultValue: 'No pudimos registrar el reporte. Llama al 106.',
        }),
      });
    }

    Linking.openURL('tel:106');
  };

  const handleSOS = () => {
    if (Platform.OS === 'web') {
      const confirmed = window.confirm(
        `${t('trip.sos_title')}\n\n${t('trip.sos_body')}`,
      );
      if (confirmed) triggerSOS();
      return;
    }
    Alert.alert(
      t('trip.sos_title'),
      t('trip.sos_body'),
      [
        { text: t('trip.sos_cancel'), style: 'cancel' },
        {
          text: t('trip.sos_call_emergency'),
          style: 'destructive',
          onPress: triggerSOS,
        },
      ],
    );
  };

  // The sheet stays open while the cancellation is sent: when the server refuses the consequence it
  // showed (verdict_changed, 00726) it asks again and shows the new one; otherwise it closes.
  const submitCancel = async (
    code: CancellationReasonCode,
    note: string | null,
    expected: DriverCancellationExpectation | null,
  ) => {
    const outcome = await cancelTrip(code, note, expected);
    if (outcome !== 'verdict_changed') setCancelReasonVisible(false);
    // TG-447: refused because the parcel is on board, and this phone had not heard so: ask again now.
    if (outcome === 'failed') void parcelCase.refresh();
    return outcome;
  };

  const offerFinish = shouldOfferFinishRide({
    status: activeTrip.status,
    rideMode: activeTrip.ride_mode,
    driver: driverLocation,
    dropoff: activeTrip.dropoff_location ?? null,
  });
  const openFinish = (fromCancel: boolean) => {
    setFinishFromCancel(fromCancel);
    finishRide.open();
  };
  const handleCancel = () => {
    if (finishRide.busy || isAdvancing || closeBlocked) return;
    triggerHaptic('warning');
    if (offerFinish) {
      openFinish(true);
      return;
    }
    setCancelInitialReason(null);
    setCancelReasonVisible(true);
  };
  // The no-show opens the same sheet, on its own reason: the server only takes it as a no-show
  // after the wait, near the pickup, and the sheet says first what cancelling does (00726).
  const openNoShow = () => {
    if (finishRide.busy || isAdvancing || closeBlocked) return;
    triggerHaptic('warning');
    setCancelInitialReason('no_show');
    setCancelReasonVisible(true);
  };

  // The far-pin sheet shows the title's distance, live (TG-78). It is open only
  // during in_progress, where the leg is the destination.
  const farPinDistanceM = etaLeg === 'dropoff' && legProgress ? legProgress.distanceM : null;

  // One notice and one main button per step (TG-96 point 8, from TG-108). «Ya terminé el
  // viaje» shows where the app is behind the ride, while the passenger has not answered, and near
  // the destination once the finish came back with an answer to see (a «no» can come by the hidden
  // check, with no toast); then it leads and the step's button steps back. During the ride without
  // stops, «Llegué al destino» is the one action.
  const finishBannerShown = showFinishBanner({
    status: activeTrip.status,
    offerFinish,
    awaitingRider: finishRide.phase === 'awaiting_rider',
    finishAnswered: finishHasAnswer(finishRide.phase),
    pendingStop: !!nextWaypoint,
  });
  const arrival = destinationArrival.state;
  const arrivalPoint = arrival.kind === 'none' ? null
    : arrival.target === 'pickup' ? activeTrip.pickup_location : activeTrip.dropoff_location;
  const arrivalPosition = usablePosition(arrivalPoint?.latitude, arrivalPoint?.longitude);
  const arrivalStraightM = driverLocation && arrivalPosition ? haversineDistance(driverLocation, arrivalPosition) : null;
  // «Llegué» goes through without asking anyone within the server's radius, or once the passenger agreed to
  // go on without GPS: there is no wait any more.
  const arrivalWaitOver = arrival.kind === 'waiting'
    && (activeTrip.driver_gps_status === 'rider_consented' || (arrivalStraightM !== null && arrivalStraightM <= FINISH_RIDE_RADIUS_M));
  // The server with 00783 takes a yes up to its bypass maximum: farther away the sheet does not promise it.
  const yesTooFar = arrival.kind === 'confirmed' && arrivalYesTooFar(activeTrip, arrival.target, driverLocation);
  // With the passenger's yes the server takes «Llegué» from here, so the step leads again (TG-403).
  const emphasis = stepEmphasis({
    finishBannerShown,
    status: nextWaypoint ? undefined : activeTrip.status,
    withinArrivalRadius: withinArrivalRadius || (arrival.kind === 'confirmed' && !yesTooFar),
  });

  // The step's action, pinned to the bottom of the sheet (TG-78): in view at every
  // snap point, and nothing that appears above it (the wait timer, a banner) can
  // move it under a finger. At most one: the main button, or the stop's
  // arrive / depart. A cargo photo step keeps its own sheet in the content.
  // The stop's two buttons have their own key: as one button that changes, a finger
  // down on «Llegué» while the arrival landed by itself sent the departure on release.
  // The saved proof is still unknown (TG-172): wait or retry, never ask again. It takes the
  // pinned action slot (TG-359): in the content it sat below the half-open sheet, out of view.
  const proofStatusUnknown = pickupProofUnknown || (deliveryProofUnknown && !nextWaypoint);
  const stepAction = proofStatusUnknown ? (
    <View testID="delivery-proof-status" style={{ gap: 8 }}>
      {detailsStatus === 'failed' ? (
        <>
          <Text variant="bodySmall" style={{ color: midnightEmber.state.warning }}>{t('trip.delivery_proof_failed')}</Text>
          <Button
            title={t('common.retry')}
            variant="outline"
            size="md"
            fullWidth
            forceDark
            onPress={() => setDetailsAttempt((n) => n + 1)}
          />
        </>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 }}>
          <ActivityIndicator size="small" color={midnightEmber.map.text.secondary} />
          <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary }}>{t('trip.delivery_proof_loading')}</Text>
        </View>
      )}
    </View>
  ) :
    actionLabel && !(activeTrip.status === 'in_progress' && nextWaypoint) && !needsDeliveryPhoto && !needsPickupPhoto && !pickupProofUnknown && !(deliveryProofUnknown && !nextWaypoint) ? (
      <Button
        testID={`trip-step-action-${emphasis}`}
        title={closeState.busy ? t('trip.charging') : actionLabel}
        size="lg"
        fullWidth
        // While charging, loading keeps white text instead of the disabled grey palette.
        // This darker green gives it 5.02:1 contrast (TG-406).
        {...stepButtonLook(closeState.busy ? 'primary' : emphasis, closeState.busy ? '#15803D' : colors.brand.orange)}
        onPress={debouncedAdvanceStatus}
        loading={isAdvancing}
        // The sheet is navy in both themes: with the light greys the reason was 2.46:1 (TG-113).
        forceDark
        disabledReason={closeState.busy ? '' : closeState.marker ? t('trip.close_pending') : activeTrip.status === 'arrived_at_destination' && !reachable ? t('common.connection_required') : closeState.storageError ? t('common.storage_unavailable') : ''}
        disabled={isAdvancing || finishRide.busy || closeBlocked || (activeTrip.status === 'arrived_at_destination' && (!reachable || !closeState.ready))}
      />
    ) : activeTrip.status === 'in_progress' && nextWaypoint && !isAtWaypoint ? (
      <Button
        key={`arrive-${nextWaypoint.id}`}
        testID="trip-step-action-secondary"
        title={t('trip.arrive_at_stop', { n: nextWaypoint.sort_order })}
        variant="outline"
        size="lg"
        fullWidth
        forceDark
        onPress={handleArriveAtWaypoint}
        loading={waypointLoading === nextWaypoint.id}
      />
    ) : activeTrip.status === 'in_progress' && isAtWaypoint && nextWaypoint ? (
      <Button
        key={`depart-${nextWaypoint.id}`}
        testID={`trip-step-action-${emphasis}`}
        title={t('trip.depart_from_stop', { n: nextWaypoint.sort_order })}
        size="lg"
        fullWidth
        {...stepButtonLook(emphasis)}
        onPress={handleDepartFromWaypoint}
        loading={waypointLoading === nextWaypoint.id}
      />
    ) : null;

  // TG-160: «Llegué» 100 to 500 m from the point waits for the passenger. The wait and its distance
  // are pinned in the sheet's footer, above the step action, so they stay in view at every snap point
  // (the lowest one is sized to the measured footer). After 60 s of silence at the destination, and
  // only when the server allows it, the driver can attest the arrival with a second confirmation.
  //
  // TG-403: the footer hangs from the bottom, so what comes and goes is over what stays: the texts, the
  // manual action, the call, and the step action, which never moves. One distance, the title's (TG-78);
  // the straight line the server holds the arrival by is said in words.
  // The passenger added a stop: the step is that stop, and the arrival comes back after it.
  const arrivalBehindStop = arrival.kind !== 'none' && arrival.target === 'destination' && !!nextWaypoint;
  // Only who booked can answer in the app: on a ride for someone else, not the person in the car. The
  // phones are the ones the trip already shows, with their rules (get_ride_contact_info, the guest card).
  const arrivalCall = isGuestTrip
    ? guestContact?.requesterPhone
      ? { label: t('guest_ride.call_requester'), onPress: () => { Linking.openURL('tel:' + guestContact.requesterPhone).catch(() => {}); } }
      : null
    : riderInfo?.phone ? { label: t('trip.call_passenger'), onPress: handleCallPassenger } : null;
  const arrivalMaxH = arrivalPanelMaxHeight({ windowH, topInset: sheetTopInset, bottomInset: insets.bottom }, stepActionH);
  const arrivalPanel = arrival.kind !== 'none' && !arrivalWaitOver && !yesTooFar && !arrivalBehindStop && (() => {
        const legMatches = (arrival.target === 'destination' && etaLeg === 'dropoff')
          || (arrival.target === 'pickup' && etaLeg === 'pickup');
        const distanceM = legMatches && legProgress ? legProgress.distanceM : null;
        const words = arrivalWords(arrival.kind, arrival.target, isGuestTrip);
        const manualShown = arrival.kind !== 'confirmed' && arrival.manualAvailable && !!arrival.requestId;
        const titleStyle = { color: midnightEmber.map.text.primary, fontWeight: '700' } as const;
        const detailStyle = { color: midnightEmber.map.text.secondary, marginTop: 4 } as const;
        return (
          // The gesture library's scroll: inside the sheet's drag, React Native's own never gets the finger.
          <ScrollView
            testID="arrival-wait"
            style={{
              maxHeight: arrivalMaxH, flexGrow: 0, marginBottom: ARRIVAL_PANEL_GAP, borderRadius: midnightEmber.radius.sheet,
              backgroundColor: midnightEmber.map.bg.elevated, borderWidth: 1, borderColor: midnightEmber.map.line.strong,
            }}
            contentContainerStyle={{ padding: 12 }}
            // Only when it does not fit: otherwise a drag here moves the sheet, as anywhere else on it.
            scrollEnabled={arrivalMaxH !== undefined && arrivalContentH > arrivalMaxH}
            onContentSizeChange={(_w, h) => setArrivalContentH(h)}
            persistentScrollbar
            indicatorStyle="white"
          >
            {arrival.kind === 'waiting' && (
              <Text variant="body" style={titleStyle}>
                {distanceM !== null ? t('trip.arrival_waiting', { distance: formatDistance(distanceM) }) : t(words.titleKey)}
              </Text>
            )}
            {/* What a screen reader hears when it changes: the state, not the metres or the seconds. */}
            <View accessibilityLiveRegion="polite">
              {arrival.kind === 'waiting' ? (
                // By the time the manual action comes it has been read for a minute, and the room is for the buttons.
                !manualShown && (
                  <Text variant="bodySmall" style={detailStyle}>
                    {t(isGuestTrip ? 'guest_ride.arrival_waiting_reason' : 'trip.arrival_waiting_reason')}
                  </Text>
                )
              ) : (
                <>
                  <Text variant="body" style={titleStyle}>{t(words.titleKey)}</Text>
                  <Text variant="bodySmall" style={detailStyle}>{t(words.detailKey)}</Text>
                </>
              )}
            </View>
            {arrival.kind !== 'confirmed' && arrival.guidanceSeconds !== null && (
              <Text variant="bodySmall" style={detailStyle}>
                {t('trip.arrival_manual_guidance', { seconds: arrival.guidanceSeconds })}
              </Text>
            )}
            {manualShown && (
              <Button
                key={`manual-arrival-${arrival.requestId}`}
                testID="manual-arrival-action"
                title={t('trip.arrival_manual_action')}
                variant="outline"
                size="md"
                fullWidth
                // The arrival panel is always dark: without forceDark the outline label follows the phone's scheme
                // and, in light mode, turns primary-700 on #18203A (2.89:1).
                forceDark
                loading={destinationArrival.submitting}
                style={{ marginTop: 12 }}
                onPress={() => {
                  Alert.alert(t('trip.arrival_manual_confirm'), undefined, [
                    { text: t('common.cancel'), style: 'cancel' },
                    { text: t('trip.arrival_manual_confirm_yes'), onPress: () => { void destinationArrival.confirmManual(); } },
                  ]);
                }}
              />
            )}
            {arrival.kind !== 'confirmed' && arrivalCall && (
              <Pressable
                testID="arrival-call"
                onPress={arrivalCall.onPress}
                accessibilityRole="button"
                accessibilityLabel={arrivalCall.label}
                style={{
                  // Under the manual action, 8 dp; under the texts, 12.
                  marginTop: manualShown ? 8 : 12,
                  borderRadius: borderRadius.xl, backgroundColor: midnightEmber.map.bg.surface,
                  borderWidth: 1, borderColor: midnightEmber.map.line.strong,
                }}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
                      minHeight: 48, paddingHorizontal: 16, paddingVertical: 8, opacity: pressed ? 0.6 : 1,
                    }}
                  >
                    <Ionicons name="call" size={18} color={midnightEmber.map.text.primary} />
                    <Text variant="body" style={{ color: midnightEmber.map.text.primary, fontWeight: '700', flexShrink: 1 }}>
                      {arrivalCall.label}
                    </Text>
                  </View>
                )}
              </Pressable>
            )}
          </ScrollView>
        );
      })();
  // The step action is measured by itself: what is left of the room is the wait's. The money line
  // comes after both: it is pinned only in what they leave (fitsPinnedMoney).
  const pinnedStep = stepAction ? <View onLayout={(e) => setStepActionH(e.nativeEvent.layout.height)}>{stepAction}</View> : null;
  const hasPinnedStep = !!(arrivalPanel || pinnedStep);
  const hasMoney = driverPaymentView(moneyRide, commissionRate) != null;
  const moneyHeight = (part: PinnedMoneyPart) =>
    moneyHeights.key === moneyKey || mountedMoneyPart.current === part ? moneyHeights[part] ?? 0 : 0;
  const pinnedPart = hasMoney
    ? PINNED_MONEY_PARTS.find((part) => fitsPinnedMoney({
      windowH, topInset: sheetTopInset, bottomInset: insets.bottom, stepH: hasPinnedStep ? pinnedStepH : 0, moneyH: moneyHeight(part),
    }))
    : undefined;
  const atDestination = activeTrip.status === 'arrived_at_destination';
  const moneyLead = atDestination ? 'auto' : undefined;
  const sheetFooter = pinnedPart || hasPinnedStep ? (
    <>
      {pinnedPart && (
        <View
          key={pinnedPart}
          ref={(view) => { mountedMoneyPart.current = view ? pinnedPart : null; }}
          testID="trip-money-pinned"
          onLayout={(e) => {
            const { height } = e.nativeEvent.layout;
            setMoneyHeights((was) => ({ ...(was.key === moneyKey ? was : null), key: moneyKey, [pinnedPart]: height }));
          }}
        >
          <DriverPaymentLine ride={moneyRide} commissionRate={commissionRate} lead={moneyLead} part={pinnedPart} />
        </View>
      )}
      {hasPinnedStep && (
        <View testID="trip-step-pinned" onLayout={(e) => setPinnedStepH(e.nativeEvent.layout.height)}>
          {arrivalPanel || null}
          {pinnedStep}
        </View>
      )}
    </>
  ) : null;
  const sheetSnapPoints = tripSheetSnapPoints({
    windowH, topInset: sheetTopInset, bottomInset: insets.bottom, footerH: sheetFooterH, moneyH: pinnedPart ? moneyHeight(pinnedPart) : 0,
  });

  return (
    <DraggableSheet
      // Round 5: smaller default sheet so the map dominates the view
      // (Uber-style). Previous: ['25%', '55%', '90%'] @ index 1 (55%)
      // gave only ~45% of the viewport to the map — too cramped on
      // mid-range Pixels. New: ['20%', '38%', '90%'] @ index 1 (38%)
      // recovers ~135px of map. The 90% snap is preserved for chat /
      // detailed actions when the driver pulls up. The percentages are of
      // the height below the header and visible map reserve (topInset), and the lowest one never
      // less than the handle and the pinned action (tripSheetSnapPoints).
      snapPoints={sheetSnapPoints}
      initialIndex={1}
      theme="dark"
      scrollable
      // BUG-235 hides the tab bar during an active trip, so this sheet
      // reaches the physical bottom edge — pad the toolbar clear of the
      // home indicator / gesture bar.
      bottomSafeArea
      topInset={mapSheetTopInset}
      // TG-8: on the web the panel's own height is what covers the map (the native sheet
      // reports through TripSheetViewport): the map's logo and "i" sit above it.
      onWebHeight={(height) => onWebSheetHeight(height, 'trip')}
      footer={sheetFooter}
      onFooterHeight={setSheetFooterH}
      style={webSheetMax !== undefined ? { maxHeight: webSheetMax } : undefined}
    >
      {Platform.OS !== 'web' && (
        <TripSheetViewport key={activeTrip.id} rideId={activeTrip.id} topInset={mapSheetTopInset} />
      )}
      {/* UX: on web, the NavigationOverlay is absolutely positioned at top:0 z:50
          and overlaps the DraggableSheet (which on web is a fixed bottom panel
          with maxHeight 85%). Shift the sheet content down when nav is active
          so the primary action button stays tappable. On native, the sheet is
          a proper bottom drawer — no overlap, so padding only applies to web. */}
      {Platform.OS === 'web' && showNavBanner && (
        <View style={{ height: 180 }} aria-hidden />
      )}

      {/* 0. Navigation overlay (when in-app nav runs for the current leg) */}
      {showNavBanner && (
        <NavigationOverlay
          currentStep={inAppNav.currentStep}
          nextStep={inAppNav.nextStep}
          progress={inAppNav.progress}
          nextManeuverDistance_m={inAppNav.nextManeuverDistance_m}
          leg={inAppNav.leg}
          vehicleRoute={inAppNav.vehicleRoute}
          isRerouting={inAppNav.isRerouting}
          isStale={inAppNav.isStale}
          onStop={inAppNav.stopNavigation}
          voiceEnabled={voiceGuidanceEnabled}
          onToggleVoice={() => setVoiceGuidanceEnabled(!voiceGuidanceEnabled)}
        />
      )}

      <TripOffShift />

      {/* Round 5: stepper moved to TOP of the sheet so the driver
          glances down once and sees: where they are in the flow → who/
          what is next → CTA. Was buried after the action button + a
          dozen banners. */}
      <TripStepper
        steps={TRIP_STEPS}
        currentStatus={activeTrip.status}
        activeDotColor={stepperActiveDotColor}
        tintBackground={stepperTint}
      />

      {/* Round 5: status-aware HERO block. Replaces the standalone
          ETABadge (which was floating below the action button and added
          one more banner). All key info — ETA, primary address, wait
          timer when applicable — lives here. */}
      <View
        style={{
          marginBottom: 12,
          paddingVertical: 12,
          paddingHorizontal: 14,
          backgroundColor: midnightEmber.map.bg.elevated,
          borderRadius: midnightEmber.radius.sheet,
          borderWidth: 1,
          borderColor: midnightEmber.map.line.hairline,
          borderTopColor: midnightEmber.map.line.strong,
        }}
      >
        {(() => {
          const status = activeTrip.status;
          const isToPickup = status === 'accepted' || status === 'driver_en_route';
          const isAtPickup = status === 'arrived_at_pickup';
          const isOnTrip = status === 'in_progress';
          const isAtDest = status === 'arrived_at_destination';
          // Primary line: status-specific summary. The minutes and the distance
          // are the leg's measurement (TG-78), the same the navigation banner
          // shows; «Llegaste…» only once the driver marked the arrival.
          const legMin = legProgress ? legMinutes(legProgress.durationS) : null;
          let primary: string;
          if (isToPickup) {
            primary = legMin !== null
              ? t('trip.eta_driver_to_pickup', { minutes: legMin })
              : t('trip.heading_to_pickup', { defaultValue: 'En camino al punto de recogida' });
          } else if (isAtPickup) {
            primary = t('trip.eta_driver_arrived', { defaultValue: 'Llegaste al punto de recogida' });
          } else if (isOnTrip) {
            primary = legMin !== null
              ? t('trip.eta_to_destination', { minutes: legMin })
              : t('trip.heading_to_destination', { defaultValue: 'En camino al destino' });
          } else if (isAtDest) {
            primary = t('trip.arrived_at_destination', { defaultValue: 'Llegaste al destino' });
          } else {
            primary = t('trip.in_progress', { defaultValue: 'Viaje activo' });
          }
          // What is left of the leg (locale-neutral "1.2 km" / "500 m").
          if ((isToPickup || isOnTrip) && legProgress) {
            primary = `${primary} · ${formatDistance(legProgress.distanceM)}`;
          }
          // Secondary line: relevant address (pickup or dropoff)
          const secondaryAddress = (isToPickup || isAtPickup)
            ? activeTrip.pickup_address
            : activeTrip.dropoff_address;
          // 00578: the rider's note for THIS endpoint ("#302 apto 4, tocar el
          // timbre"). Only here and in the route card — never on the offer.
          const secondaryNote = (isToPickup || isAtPickup)
            ? activeTrip.pickup_notes
            : activeTrip.dropoff_notes;
          return (
            <>
              <Text
                variant="h4"
                style={{
                  color: midnightEmber.map.text.primary,
                  fontWeight: '700',
                  marginBottom: 4,
                }}
              >
                {primary}
              </Text>
              {secondaryAddress ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons
                    name="location-outline"
                    size={14}
                    color={midnightEmber.map.text.tertiary}
                  />
                  <Text
                    variant="bodySmall"
                    style={{ color: midnightEmber.map.text.secondary, flex: 1 }}
                    numberOfLines={2}
                  >
                    {secondaryAddress}
                  </Text>
                </View>
              ) : null}
              {secondaryNote ? (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: 6,
                    marginTop: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderRadius: midnightEmber.radius.input,
                    backgroundColor: 'rgba(245,158,11,0.14)',
                  }}
                  accessibilityLabel={`${t('trip.rider_note', { defaultValue: 'Nota del pasajero' })}: ${secondaryNote}`}
                >
                  <Ionicons name="chatbubble-ellipses-outline" size={14} color={midnightEmber.state.warning} style={{ marginTop: 2 }} />
                  <View style={{ flex: 1 }}>
                    <Text variant="caption" style={{ color: midnightEmber.state.warning, fontWeight: '600' }}>
                      {t('trip.rider_note', { defaultValue: 'Nota del pasajero' })}
                    </Text>
                    <Text variant="bodySmall" style={{ color: midnightEmber.map.text.primary }} numberOfLines={3}>
                      {secondaryNote}
                    </Text>
                  </View>
                </View>
              ) : null}
              {/* WaitTimer renders INSIDE the hero block during arrived_at_pickup:
                  it's the most prominent info while the rider is on the curb. It
                  comes with the step, before driver_arrived_at (which arrives with
                  the next read of the trip): appearing later, it pushed what is
                  below it under the driver's finger (TG-96 point 13). It counts from
                  waitStartsAt: a scheduled ride reached early counts from its hour (00740). */}
              {isAtPickup ? (
                <View style={{ marginTop: 8 }}>
                  <WaitTimer startsAt={waitStartsAt(activeTrip)} rules={waitRules} paymentMethod={activeTrip.payment_method} />
                </View>
              ) : null}
            </>
          );
        })()}
      </View>

      <TripActionFeedback style={{ marginBottom: 12 }} controls={!finishRide.visible} onRetry={(marker) => {
        const status = useDriverRideStore.getState().activeTrip?.status;
        if (marker.path === 'regular' && status === 'arrived_at_destination') void advanceStatus();
        else if (marker.path === 'gps') finishRide.open();
      }} />

      {/* TG-447: nobody receives the parcel of a business, or it goes back to it. */}
      {hasParcel && activeTrip.status === 'in_progress' && (
        <ParcelCard
          parcel={parcel}
          readAt={parcelCase.readAt}
          busy={parcelCase.busy}
          recipientName={deliveryDetails?.recipient_name}
          recipientPhone={deliveryDetails?.recipient_phone}
          shortCode={activeTrip.id.slice(0, 8)}
          onFailedContact={parcelCase.logFailedContact}
          onNotDelivered={() => parcelCase.report('nobody_there', null, driverLocation)}
          onTimeUp={parcelCase.refresh}
        />
      )}

      {/* Who am I picking up? Passenger identity + quick chat. Hidden until
          the rider profile resolves (best-effort fetch). */}
      {guestContact && (
        <View style={{ gap: 8, padding: 12, marginBottom: 12 }}>
          <Text variant="body" style={{ color: midnightEmber.map.text.primary }}>
            {t('guest_ride.pickup', { name: guestContact.name })}
          </Text>
          {guestContact.passengerPhone && <Button
            title={t('guest_ride.call_passenger')}
            variant="outline"
            forceDark
            onPress={() => Linking.openURL('tel:' + guestContact.passengerPhone).catch(() => {})}
          />}
          {guestContact.requesterPhone && <Button
            title={t('guest_ride.call_requester')}
            variant="outline"
            forceDark
            onPress={() => Linking.openURL('tel:' + guestContact.requesterPhone).catch(() => {})}
          />}
        </View>
      )}
      {!isGuestTrip && riderInfo ? (
        <RiderInfoCard
          riderName={riderInfo.name}
          riderAvatarUrl={riderInfo.avatarUrl}
          riderRating={riderInfo.rating}
          rideId={activeTrip.id}
          riderPhone={riderInfo.phone}
          onCall={handleCallPassenger}
        />
      ) : null}

      {/* TG-478: how many people to pick up, when it is more than one. */}
      {passengers !== null && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12, paddingHorizontal: 4 }}>
          <Ionicons name="people" size={16} color={midnightEmber.map.text.primary} />
          <Text variant="bodySmall" style={{ color: midnightEmber.map.text.primary, fontWeight: '700' }}>
            {t('home.passenger_count', { count: passengers })}
          </Text>
        </View>
      )}

      {/* «Ya terminé el viaje»: at the destination on an earlier step, or during the ride with
          a stop pending, or once the finish came back with an answer to see; while the passenger
          has not answered, a way back to the sheet even away from the destination (showFinishBanner). */}
      {finishBannerShown && (
        <FinishRideBanner onPress={() => openFinish(false)} disabled={isAdvancing || finishRide.busy} />
      )}

      {/* BUG-246: GPS unavailable + rider consent state */}
      <GpsConsentBanner
        rideId={activeTrip.id}
        driverLocation={driverLocation}
        driverGpsStatus={activeTrip.driver_gps_status}
        rideStatus={activeTrip.status}
      />

      {/* Pickup photo required when arriving at pickup for cargo ride */}
      {needsPickupPhoto && (
        <DeliveryPhotoSheet
          rideId={activeTrip.id}
          phase="pickup"
          onPhotoUploaded={() => {
            setPickupUploadedFor(activeTrip.id);
          }}
          recipientName={deliveryDetails?.recipient_name}
          recipientPhone={deliveryDetails?.recipient_phone}
          specialInstructions={deliveryDetails?.special_instructions}
          onRideChanged={requestTripSync}
        />
      )}

      {/* Delivery photo required before completing a cargo ride */}
      {needsDeliveryPhoto && !nextWaypoint && parcel?.state !== 'held' && (
        <DeliveryPhotoSheet
          rideId={activeTrip.id}
          phase="delivery"
          onPhotoUploaded={() => {
            setDeliveryUploadedFor(activeTrip.id);
            // Auto-advance to complete after photo upload
            debouncedAdvanceStatus();
          }}
          recipientName={deliveryDetails?.recipient_name}
          recipientPhone={deliveryDetails?.recipient_phone}
          specialInstructions={deliveryDetails?.special_instructions}
          otpValidatedAt={deliveryDetails?.delivery_otp_validated_at}
          onRideChanged={requestTripSync}
        />
      )}

      {/* TG-109: the money line is pinned in the footer (sheetFooter); at the destination, where the
          money changes hands, the notes that say where it goes are here. When the line does not fit
          whole in the footer, all of it is here, after the step's own actions. */}
      {/* Not a card: it keeps the inset of the cards' own text, away from the edge of the sheet. */}
      <View style={{ paddingHorizontal: 14 }}>
        <DriverPaymentLine
          ride={moneyRide}
          commissionRate={commissionRate}
          lead={moneyLead}
          notes={atDestination}
          size="compact"
          part={pinnedPart === 'pinned' ? 'notes' : 'all'}
        />
      </View>

      {/* Cancel — lower visual hierarchy than the primary action */}
      {canCancel && (
        <Button
          title={t('trip.cancel_trip')}
          variant="outline"
          size="md"
          fullWidth
          forceDark
          onPress={handleCancel}
          className="mb-2 opacity-80"
        />
      )}

      {canReportParcel && (
        <Button
          title={t('parcel.report')}
          variant="outline"
          size="md"
          fullWidth
          forceDark
          disabled={parcelCase.busy || isAdvancing}
          onPress={() => { triggerHaptic('warning'); setParcelReportVisible(true); }}
          className="mb-2 opacity-80"
        />
      )}

      {/* 2. Bottom toolbar — navigate / compass / chat / SOS */}
      <TripActionToolbar
        navTarget={navTarget ?? null}
        inAppNavActive={inAppNav.isNavigating}
        onStartInAppNav={(target) =>
          inAppNav.startNavigation(target, navLeg === 'dropoff' ? pendingNavWaypoints : [], { leg: navLeg })
        }
        onSOS={handleSOS}
        rideId={activeTrip.id}
        riderPhone={isGuestTrip ? null : riderInfo?.phone ?? null}
        onCallPassenger={handleCallPassenger}
      />

      {/* Chained ride banner */}
      {activeTrip.next_ride_id && (
        <View
          style={{
            backgroundColor: `${midnightEmber.state.info}1F`, // ~12% tint
            borderColor: `${midnightEmber.state.info}66`, // ~40%
            borderWidth: 1,
            borderRadius: midnightEmber.radius.card,
            paddingVertical: 10,
            paddingHorizontal: 14,
            marginBottom: 12,
            flexDirection: 'row',
            alignItems: 'center',
          }}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          <Ionicons name="link-outline" size={18} color={midnightEmber.state.info} />
          <Text
            variant="bodySmall"
            style={{ marginLeft: 8, flex: 1, color: midnightEmber.state.info }}
          >
            {t('trip.next_ride_queued', { defaultValue: 'Próximo viaje asignado' })}
          </Text>
        </View>
      )}

      {/* Round 5: stepper, ETABadge, and WaitTimer all moved into the
          hero block at the top of the sheet. The standalone components
          are gone — their content lives in the same visual zone now. */}

      <NoShowAction
        key={activeTrip.id}
        status={activeTrip.status}
        start={waitStartsAt(activeTrip)}
        onPress={openNoShow}
      />

      {/* DE-2.1: Arriving at waypoint banner */}
      {nearWaypoint && nextWaypoint && (
        <View
          style={{
            backgroundColor: `${midnightEmber.state.success}1F`,
            padding: 10,
            borderRadius: midnightEmber.radius.input,
            marginBottom: 6,
            borderWidth: 1,
            borderColor: midnightEmber.map.line.hairline,
          }}
        >
          <Text
            variant="caption"
            style={{ color: midnightEmber.state.success, textAlign: 'center' }}
          >
            {t('trip.arriving_waypoint', { n: nextWaypoint.sort_order })}
          </Text>
        </View>
      )}

      {/* 7. Route info (pickup / dropoff / waypoints) */}
      <RouteInfoCard
        status={activeTrip.status}
        pickupAddress={activeTrip.pickup_address}
        dropoffAddress={activeTrip.dropoff_address}
        pickupNotes={activeTrip.pickup_notes}
        dropoffNotes={activeTrip.dropoff_notes}
        waypoints={waypoints}
        nextLegAddress={nextWaypoint?.address ?? null}
      />

      {/* Scheduled ride banner */}
      {activeTrip.scheduled_at && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: `${midnightEmber.state.info}1F`,
            borderColor: midnightEmber.map.line.hairline,
            borderWidth: 1,
            borderRadius: midnightEmber.radius.card,
            paddingVertical: 8,
            paddingHorizontal: 12,
            marginBottom: 12,
          }}
        >
          <Ionicons name="time-outline" size={16} color={midnightEmber.state.info} />
          <Text
            variant="bodySmall"
            style={{ marginLeft: 8, color: midnightEmber.state.info }}
          >
            {t('home.scheduled_at', { time: new Date(activeTrip.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: cubaTimeZone(activeTrip.scheduled_at) }) })}
          </Text>
        </View>
      )}

      {/* 9. Rider preferences (collapsible) */}
      <RiderPreferencesChips preferences={activeTrip.rider_preferences as any} />

      {/* 10. Delivery details (cargo) */}
      {isDeliveryRide && <DeliveryDetailsCard details={deliveryDetails} />}

      {/* Cargo + Corporate badges */}
      <TripBadgesRow
        isCargo={isCargoRide(activeTrip)}
        isCorporate={!!activeTrip.corporate_account_id}
        isMotoDeportiva={activeTrip.service_type === 'moto_deportiva'}
      />

      {/* PR-C: surge indicator removed from the active-trip view. The
          driver already saw the surge multiplier in the IncomingRideCard
          before accepting; repeating it during the drive adds noise.
          The post-trip TripCompleteView still shows it as part of the
          earnings breakdown so the surge stays visible where it
          actually matters (the receipt). */}

      {/* 00537 far-pin override (incident b428022b): the dropoff pin can be
          geocoded far from the real destination. When the server rejects
          arrived_at_destination with too_far_for_bypass, offer the driver an
          explicit "the passenger already arrived — finish here" instead of a
          dead-end error (which once made a driver drive 1.6 km back, empty,
          to a phantom pin). Confirm retries with p_confirm_far: true. */}
      <Modal
        visible={!!farPinPrompt}
        transparent
        animationType="fade"
        onRequestClose={dismissFarPinPrompt}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }}>
          <View
            style={{
              backgroundColor: midnightEmber.map.bg.elevated,
              borderTopLeftRadius: midnightEmber.radius.sheet,
              borderTopRightRadius: midnightEmber.radius.sheet,
              paddingHorizontal: 20,
              paddingTop: 20,
              paddingBottom: 32,
            }}
          >
            <Text variant="h4" style={{ color: midnightEmber.map.text.primary, marginBottom: 4 }}>
              {t('trip.far_pin_title', { defaultValue: 'Estás lejos del destino marcado' })}
            </Text>
            <Text variant="body" style={{ color: midnightEmber.map.text.secondary, marginBottom: 20 }}>
              {farPinDistanceM != null
                ? t('trip.far_pin_body_distance', {
                    defaultValue: 'El destino marcado está a {{distance}}. Si el pasajero ya llegó a su destino real, puedes finalizar aquí.',
                    distance: formatDistance(farPinDistanceM),
                  })
                : t('trip.far_pin_body', {
                    defaultValue: 'Si el pasajero ya llegó a su destino real, puedes finalizar aquí.',
                  })}
            </Text>
            <Pressable
              onPress={() => advanceStatus({ confirmFar: true })}
              disabled={isAdvancing || finishRide.busy || closeBlocked || (activeTrip.status === 'arrived_at_destination' && (!reachable || !closeState.ready))}
              accessibilityRole="button"
              accessibilityLabel={t('trip.far_pin_confirm', { defaultValue: 'El pasajero ya llegó — Finalizar aquí' })}
              style={{
                alignItems: 'center',
                paddingVertical: 16,
                marginBottom: 8,
                borderRadius: midnightEmber.radius.card,
                backgroundColor: midnightEmber.accent[500],
                opacity: isAdvancing ? 0.6 : 1,
              }}
            >
              <Text variant="body" style={{ color: midnightEmber.map.text.onAccent, fontWeight: '700' }}>
                {t('trip.far_pin_confirm', { defaultValue: 'El pasajero ya llegó — Finalizar aquí' })}
              </Text>
            </Pressable>
            <Pressable
              onPress={dismissFarPinPrompt}
              accessibilityRole="button"
              style={{ paddingVertical: 14, alignItems: 'center' }}
            >
              <Text variant="body" style={{ color: midnightEmber.map.text.secondary, fontWeight: '600' }}>
                {t('trip.far_pin_cancel', { defaultValue: 'Cancelar' })}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Cancel sheet (00726, TG-64): the reason, what cancelling does (the pause of offers),
          an optional text (required for "Otro motivo"). Exempt reasons do not pause. */}
      <CancelTripSheet
        visible={cancelReasonVisible}
        rideId={activeTrip.id}
        initialReason={cancelInitialReason}
        onClose={() => setCancelReasonVisible(false)}
        onConfirm={submitCancel}
      />

      {hasParcel && (
        <ParcelReportSheet
          visible={parcelReportVisible && canReportParcel}
          busy={parcelCase.busy}
          near={!driverLocation || withinArrivalRadius}
          kind={parcel.kind}
          state={parcel.state}
          onNobodyThere={() => parcelCase.startAbsence(driverLocation)}
          onRefused={() => parcelCase.report('refused', null, driverLocation)}
          onCannotContinue={(note) => parcelCase.report('cannot_continue', note, driverLocation)}
          onClose={closeParcelReport}
        />
      )}

      <FinishRideSheet
        visible={finishRide.visible}
        phase={finishRide.phase}
        busy={finishRide.busy}
        cashAvailable={finishRide.cashAvailable}
        cashAllowed={!activeTrip.corporate_account_id && ['tricicoin', 'mixed'].includes(activeTrip.payment_method)}
        fromCancel={finishFromCancel}
        pickupAddress={activeTrip.pickup_address}
        dropoffAddress={activeTrip.dropoff_address}
        ride={activeTrip}
        commissionRate={commissionRate}
        rideShortCode={activeTrip.id.slice(0, 8)}
        onConfirm={finishRide.confirm}
        onCollectCash={finishRide.collectCash}
        onClose={finishRide.close}
        onCancelAnyway={() => {
          finishRide.close();
          setCancelReasonVisible(true);
        }}
      />
    </DraggableSheet>
  );
}
