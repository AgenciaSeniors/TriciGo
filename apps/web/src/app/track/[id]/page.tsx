'use client';

import { useRideGuestLabel } from '@tricigo/api';
import { useRidePageSession } from '@/hooks/useRidePageSession';
import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useTranslation } from '@tricigo/i18n/web';
import { AppError, getSupabaseClient, isRideTooFarError, rideService, deliveryService, nearbyService, notificationService, rideReceiptErrorReason } from '@tricigo/api';
import type { RideReceiptErrorReason } from '@tricigo/api';
import { addedTripMinutes, cancellationReasonText, formatCUP, formatTRC, generateReceiptHTML, getErrorMessage, haversineDistance, isFinishAwaitingRider, riderChargedTotal, shouldOfferMotoFallback, rideFareBreakdown, canInviteToSplit, riderExpectedFareCup, riderExpectedFareTrc, settledSplitFare, requesterOwnPayment, rideDriverMarkerType, formatPhoneForDisplay, searchElapsedSeconds, searchStartedAtMs, rideWithArrivalAnswer, rideShortCode, searchingDriverCount, usablePosition } from '@tricigo/utils';
import { serviceMarkerType } from '@tricigo/utils';
import { useRideSplitRows } from '@tricigo/api/hooks/useRideSplitRows';
import { useRideFareRecord } from '@tricigo/api/hooks/useRideFareRecord';
import { mergeRideDetail } from '@tricigo/api/rideDetail';
import { SplitChargeRows } from '@/components/SplitChargeRows';
import { FareLines } from '@/components/FareLines';
import type { RideWithDriver, Waypoint } from '@tricigo/types';
import type { RideCancelExpectation, RideWithRedispatch } from '@tricigo/api/services/ride';
import { useDriverPosition } from '../../../hooks/useDriverPosition';
import { useRiderLocationSharing } from '../../../hooks/useRiderLocationSharing';
import { useSearchingRide } from '../../../hooks/useSearchingRide';
import { useSearchingDrivers } from '../../../hooks/useSearchingDrivers';
import { useUnreadChatCount } from '../../../hooks/useUnreadChatCount';
import { useTripProgress } from '../../../hooks/useTripProgress';
import { TipFlow } from '../../../components/TipFlow';
import { RateDriverCard } from '../../../components/RateDriverCard';
import { useReadAgain } from '../../../hooks/useReadAgain';
import { trackRideCanceled } from '../../../lib/rideEvents';
import { AddressAutocomplete } from '../../../components/AddressAutocomplete';
import { DriverCard } from '../DriverCard';
import { RideStatusCard, type TrackReader } from '../RideStatusCard';
import { RouteCard } from '../RouteCard';
import { TrackNotice } from '../TrackNotice';
import { TrackPanel } from '../TrackPanel';
import { TrackLoading, TrackUnavailable } from '../TrackState';
import { AlertIcon, BackIcon, ChatIcon, CheckIcon, CloseCircleIcon, LinkIcon, MailIcon, PackageIcon, PhoneIcon, PinIcon, PlusIcon, ReceiptIcon, WhatsAppIcon } from '../icons';
import { AddStopDialog } from './AddStopDialog';
import { CancelRideDialog } from './CancelRideDialog';
import { FareSplitCard } from './FareSplitCard';
import { SupportHelpCard } from './SupportHelpCard';
import { FareRaiseCard } from './FareRaiseCard';
import { ArrivalRequestCard } from './ArrivalRequestCard';
import { SosButton, type SosOutcome } from './SosButton';
import { StopPickerMap } from './StopPickerMap';
import { DeliveryShareButton } from './DeliveryShareButton';
import { TripShareStatus } from './TripShareStatus';
import { useRideOfferStats } from './useRideOfferStats';
import { pointsKey, pointsOf, routeThrough } from './tripWay';
import { useTripShare } from '../../../hooks/useTripShare';
import { createShareReadGuard, keepShareToken, rideShareText, shareOrCopy, withoutShareToken } from '../../../lib/rideShare';
import { useShareAction, wasShared } from '../../../lib/useShareAction';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { buildShareUrl } from '@tricigo/utils/shareRide';
import { redirectToLogin } from '@/lib/loginReturn';
import { useShownAddress } from '@/lib/useShownAddress';
import { MapLoading } from '@/components/MapStatus';
import { MapThemeStyle } from '@/components/MapThemeStyle';
import './track.css';

// Inline "hace X" formatter (parity con formatTimeAgo de @tricigo/utils, que
// no está re-exportado del index del paquete). Usado por el banner "Visto hace X",
// que lo mete en un texto traducido: va traducido también (TG-92).
function formatTimeAgo(timestampMs: number, t: (key: string, options?: Record<string, unknown>) => string): string {
  const diffMin = Math.floor((Date.now() - timestampMs) / 60000);
  if (diffMin < 1) return t('web:track.seen_now', { defaultValue: 'ahora' });
  if (diffMin < 60) return t('web:track.seen_minutes_ago', { minutes: diffMin, defaultValue: 'hace {{minutes}} min' });
  return t('web:track.seen_hours_ago', { hours: Math.floor(diffMin / 60), defaultValue: 'hace {{hours}}h' });
}

/** The server takes a rider's cancel in these (and the app offers it in the same ones). */
const CANCELABLE_STATUSES: readonly string[] = ['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup'];

/** The stops of a trip are read again this often, whatever Realtime says. */
const STOPS_READ_MS = 15_000;

const TrackingMap = dynamic(() => import('../TrackingMap'), {
  ssr: false,
  loading: () => <MapLoading />,
});

/* ── Main Page ── */
export default function TrackRidePage() {
  const { id } = useParams<{ id: string }>();
  const session = useRidePageSession();
  return <TrackedRide key={id + '/' + (session.userId ?? '')} rideId={id} {...session} />;
}

function TrackedRide({ rideId, userId, authLoading }: {
  rideId: string;
  userId: string | null;
  authLoading: boolean;
}) {
  const { t, i18n } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const router = useRouter();

  // Auth guard (BUG-004 fix)

  useEffect(() => {
    if (!authLoading && !userId) redirectToLogin(router);
  }, [authLoading, userId, router]);

  const [ride, setRide] = useState<RideWithRedispatch<RideWithDriver> | null>(null);
  const guest = useRideGuestLabel(ride, userId, true);
  const canInvite = !!userId && userId === ride?.customer_id && ride.status !== 'searching' && canInviteToSplit(ride);
  const splitRideId = userId && ride?.customer_id === userId && ride.status !== 'canceled'
    && (ride.is_split || canInvite || (ride.status === 'in_progress' && ride.payment_method === 'tricicoin'))
    ? ride.id
    : undefined;
  const splitPollMs = ride?.status === 'completed' || ride?.status === 'disputed' ? undefined : 20_000;
  const { rows: splitRows, reload: reloadSplits } = useRideSplitRows(splitRideId, splitPollMs);
  const fareRecord = useRideFareRecord(ride);
  const [loading, setLoading] = useState(true);
  // Which notice to show, translated while rendering: a change of language does not read again.
  const [error, setError] = useState<'not_found' | 'error_loading' | null>(null);
  // "Reintentar" starts the reading again, with its poll.
  const [attempt, setAttempt] = useState(0);
  // Reads that failed in a row with the ride on screen: from the second one the page says that
  // what it shows is old, instead of "Actualizando en tiempo real".
  const [failedReads, setFailedReads] = useState(0);
  const { busy: sharing, outcome: shareOutcome, share, clear: forgetShare } = useShareAction(rideId);
  // What to tell the rider when sharing could not finish by itself.
  const [shareProblem, setShareProblem] = useState<{ token: string | null } | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  // The ride the person was asked about: a poll never changes the ride of an open question.
  const [cancelExpectation, setCancelExpectation] = useState<RideCancelExpectation | null>(null);
  // Moto Deportiva has a single pilot: after 2 minutes searching, offer a regular moto.
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [switchingToMoto, setSwitchingToMoto] = useState(false);
  const searchingMoto = ride?.status === 'searching' && ride?.service_type === 'moto_deportiva';
  useEffect(() => {
    if (!searchingMoto) return;
    const id = setInterval(() => setNowMs(Date.now()), 5_000);
    return () => clearInterval(id);
  }, [searchingMoto]);
  const [switchFailed, setSwitchFailed] = useState(false);
  const [sosOutcome, setSosOutcome] = useState<SosOutcome | null>(null);
  // The answer to "¿Continuar igual o cancelar sin cargo?".
  const [gpsAnswer, setGpsAnswer] = useState<'sending' | 'failed' | null>(null);
  const [codeCopy, setCodeCopy] = useState<'copied' | 'failed' | null>(null);
  const [deliveryDetails, setDeliveryDetails] = useState<{
    recipient_name?: string; recipient_phone?: string; package_description?: string;
    package_category?: string; estimated_weight_kg?: number; client_accompanies?: boolean;
    pickup_photo_url?: string | null; delivery_photo_url?: string | null;
    delivery_otp?: string | null;
  } | null>(null);
  // Driver position via polling RPC (BUG-277 — the broadcast channel is dead;
  // the GPS loop only writes via update_driver_position). Active only while a
  // driver is assigned and the ride is in flight.
  const driverActive = !!ride && ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress'].includes(ride.status);
  // TG-356: the marker stays until the ride is completed, as in the app. At arrived_at_destination
  // the server still answers the rider (00794); the ETA, the stuck and signal banners and the chat
  // keep following driverActive.
  const driverOnMap = driverActive || ride?.status === 'arrived_at_destination';
  const driverPos = useDriverPosition(ride?.driver_id, driverOnMap);
  // Memoized on the primitive coords: useDriverPosition re-renders ~1/s even
  // with an unchanged position (lastSampleAt), and a fresh object identity per
  // render re-fired every effect depending on it (the ETA effect cancelled its
  // own in-flight route fetch every second and never resolved).
  const positionAssignment = useRef({ driverId: ride?.driver_id, previousSample: null as number | null });
  if (positionAssignment.current.driverId !== ride?.driver_id) {
    positionAssignment.current = { driverId: ride?.driver_id, previousSample: driverPos.lastSampleAt };
  }
  const sampleMatchesDriver = positionAssignment.current.previousSample === null
    || positionAssignment.current.previousSample !== driverPos.lastSampleAt;
  const driverLat = sampleMatchesDriver ? driverPos.position?.latitude : undefined;
  const driverLng = sampleMatchesDriver ? driverPos.position?.longitude : undefined;
  const driverLocation = useMemo(
    () => (driverOnMap && driverLat != null && driverLng != null ? { lat: driverLat, lng: driverLng } : null),
    [driverOnMap, driverLat, driverLng],
  );

  // Unread in-app chat badge (parity con useUnreadChatCount móvil) — polls while
  // a driver is assigned so the rider sees pending messages from the map view.
  const { count: unreadChatCount, markRead: markChatRead } = useUnreadChatCount(
    driverActive ? ride?.id : null,
    userId,
  );

  // Share the rider's location with the driver during the pickup phase so the
  // driver app shows the rider's pin (parity con useRiderLocationSharing móvil).
  useRiderLocationSharing(ride?.requester_rides_along !== false ? ride?.id : undefined, ride?.status, userId);

  // Persistent driver search: heartbeat + radius-expansion while searching
  // (parity con el loop de useRide.ts). Never auto-cancels.
  const { searchRound } = useSearchingRide(ride?.id, ride?.status === 'searching');

  // Presence of drivers reviewing the request + fast accept broadcast
  // (parity con useSearchingDrivers). Best-effort; polling stays authoritative.
  const { drivers: searchingDrivers } = useSearchingDrivers(
    ride?.id,
    ride?.status === 'searching',
    () => { fetchRide(); },
  );
  // Drivers with a live offer (TG-18, point 12), only for the requester and this search of the ride.
  const pendingOfferCount = useRideOfferStats(rideId, ride?.status === 'searching' && !!userId && ride.customer_id === userId
    ? [userId, ride.id, ride.driver_redispatch_at ?? searchStartedAtMs(ride)].join('/')
    : null);

  // Dynamic ETA (min) recomputed from the driver's live position toward the
  // current target (pickup before in_progress, dropoff during the trip).
  const [dynamicEta, setDynamicEta] = useState<{ min: number; toDropoff: boolean } | null>(null);
  // A time measured to the pickup says nothing about the destination.
  const dynamicEtaMin = dynamicEta && dynamicEta.toDropoff === (ride?.status === 'in_progress') ? dynamicEta.min : null;

  // Trip progress bar (parity con useTripProgress móvil): the pickup→dropoff
  // polyline + total distance, captured once the trip starts so the driver
  // can be projected onto it for a monotonic progress %.
  const [tripRoute, setTripRoute] = useState<{ way: string; coordinates: { latitude: number; longitude: number }[]; distanceM: number } | null>(null);

  // "Conductor no se mueve" detection (parity con el banner stuck de
  // RideActiveView): track when the driver's coordinates last changed.
  const [driverStuck, setDriverStuck] = useState(false);
  const lastMovePosRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastMoveAtRef = useRef<number>(Date.now());

  // Nearby vehicles (shown during searching)
  const [nearbyVehicles, setNearbyVehicles] = useState<Array<{ latitude: number; longitude: number; heading?: number | null; vehicle_type?: string }>>([]);

  // The ride is completed and not rated yet (RateDriverCard says so).
  const [canRate, setCanRate] = useState(false);

  const mapboxToken = process.env.NEXT_PUBLIC_MAPBOX_TOKEN || '';

  // Add-stop mid-ride state (parity con RideActiveView). Waypoints come from
  // getRideWaypoints (RPC extracts lat/lng from the opaque GEOGRAPHY column).
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [addStopOpen, setAddStopOpen] = useState(false);
  const [showStopMap, setShowStopMap] = useState(false);
  const [estimatingStop, setEstimatingStop] = useState(false);
  const [addingStop, setAddingStop] = useState(false);
  const [pendingStop, setPendingStop] = useState<
    | { id: string; address: string; latitude: number; longitude: number; extraDistanceKm: number; extraFareCup: number; extraDurationMin: number; estimateFailed?: boolean }
    | null
  >(null);
  const [maxStopsReached, setMaxStopsReached] = useState(false);
  const [addStopFailure, setAddStopFailure] = useState<string | null>(null);
  /** Why the stop just chosen does not fit in the ride (TG-397). Said by the field, to choose another. */
  const [stopTooFar, setStopTooFar] = useState<string | null>(null);
  const [finishBusy, setFinishBusy] = useState(false);
  const [finishFailed, setFinishFailed] = useState(false);
  const finishSubmittingRef = useRef(false);
  const [dismissedFinishRequests, setDismissedFinishRequests] = useState<ReadonlySet<string>>(() => new Set());

  // Completion extras state (parity con RideCompleteView).
  const [downloadingReceipt, setDownloadingReceipt] = useState(false);
  const [receiptFailed, setReceiptFailed] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [receiptEmailed, setReceiptEmailed] = useState(false);
  const [receiptEmailError, setReceiptEmailError] = useState<RideReceiptErrorReason | null>(null);
  const [showRatingReminder, setShowRatingReminder] = useState(false);

  const rideStatusRef = useRef(ride?.status);
  rideStatusRef.current = ride?.status;
  // Consecutive "not found" polls (RLS reject / inexistent ride). After a few
  // the poll slows down, so it doesn't hammer the DB for a ride the user can
  // never see; a transient null still tolerates a couple of retries.
  const notFoundStreakRef = useRef(0);
  // A read that started before "Dejar de compartir" finished never changes the
  // ride's link: the network can hold it for seconds and answer with a link the
  // server no longer has (TG-18, cross-review R1-01).
  const [shareReads] = useState(createShareReadGuard);

  const fetchRide = useCallback(async () => {
    if (!userId) return;
    const read = shareReads.start();
    try {
      const data = await rideService.getRideWithDriver(rideId);
      // A transient failure of one 3s poll must NOT take down the live view:
      // only surface the full-page error before the FIRST successful load
      // (rideStatusRef is set once a ride rendered). Success clears any error
      // so the page self-heals when connectivity returns.
      if (data?.id === rideId && data.customer_id === userId) {
        notFoundStreakRef.current = 0;
        setRide((held) => {
          if (data.version != null && held?.version != null && data.version < held.version) return held;
          const micros = (at?: string | null) => at ? Date.parse(at) * 1000
            + Number((/\.(\d+)/.exec(at)?.[1] ?? '').padEnd(6, '0').slice(3, 6)) : NaN;
          if (held) {
            const previous = micros(held.updated_at); const incoming = micros(data.updated_at);
            const release = data.status === 'searching' && held.status !== 'searching';
            const changedDriver = held.driver_id !== data.driver_id;
            const tupleChanged = changedDriver || held.status !== data.status
              || (held.driver_redispatch_at ?? null) !== (data.driver_redispatch_at ?? null);
            if (tupleChanged && Number.isFinite(previous) && incoming === previous) return held;
            // Polling can miss searching when another driver accepts immediately.
            const beforePickup = ['accepted', 'driver_en_route', 'arrived_at_pickup'];
            const reassigned = changedDriver && !!held.driver_id && !!data.driver_id
              && Number.isFinite(previous) && Number.isFinite(incoming) && incoming > previous
              && beforePickup.includes(held.status) && beforePickup.includes(data.status);
            const order = ['searching','accepted','driver_en_route','arrived_at_pickup','in_progress','arrived_at_destination','completed','canceled','disputed'];
            if (!release && !reassigned && data.status !== 'canceled' && order.indexOf(data.status) < order.indexOf(held.status)) return held;
            if (Number.isFinite(previous) && Number.isFinite(incoming) && incoming < previous) return held;
            if ((release || (changedDriver && !!held.driver_id))
              && !(Number.isFinite(previous) && Number.isFinite(incoming) && incoming > previous)) return held;
            if (release && !['accepted', 'driver_en_route', 'arrived_at_pickup'].includes(held.status)) return held;
            if (['completed', 'canceled', 'disputed'].includes(held.status) && data.status !== held.status
              && !(held.status === 'completed' && data.status === 'disputed')) return held;
          }
          if (data.status === 'searching' && data.driver_id) return held;
          // One read of the driver can fail while the ride arrives: the plate stays, for the same driver and vehicle.
          const next = mergeRideDetail(held, data);
          return read.startedBeforeRevoke() ? keepShareToken(held, next) : next;
        });
        setError(null);
        setFailedReads(0);
      } else if (!rideStatusRef.current) {
        notFoundStreakRef.current += 1;
        setError('not_found');
      } else {
        // Nothing where there was a ride: what is on screen is no longer live.
        setFailedReads((n) => n + 1);
      }
    } catch {
      if (rideStatusRef.current) setFailedReads((n) => n + 1);
      else setError('error_loading');
    } finally {
      setLoading(false);
    }
  }, [rideId, userId, shareReads]);

  const retryLoad = () => {
    notFoundStreakRef.current = 0;
    setError(null);
    setLoading(true);
    setAttempt((n) => n + 1);
  };

  // The polling stops when the ride ends. If the read that closed it did not
  // bring who drove, the rating is missing: read it again when the connection
  // or the tab comes back.
  const driverMissing = ride?.status === 'completed' && !!ride.driver_id && !ride.driver_user_id;
  useReadAgain(fetchRide, driverMissing);
  // Neither may ever come: a read can fail with the connection up.
  useEffect(() => {
    if (!driverMissing) return;
    let wait = 5_000;
    let timer = setTimeout(function again() {
      void fetchRide();
      wait = Math.min(wait * 2, 60_000);
      timer = setTimeout(again, wait);
    }, wait);
    return () => clearTimeout(timer);
  }, [driverMissing, fetchRide]);

  // "Viaje compartido · Dejar de compartir" and the share mark (TG-18, point 7).
  const onShareRevoked = useCallback(() => {
    shareReads.revoked();
    // An update queued before this one (a read that answered while the revoke
    // was on its way) comes first, so its link goes too.
    setRide(withoutShareToken);
    // The link left on screen to copy by hand no longer opens the trip.
    setShareProblem(null);
    fetchRide();
  }, [shareReads, fetchRide]);
  const tripShare = useTripShare({ rideId, shareToken: ride?.share_token, guestRide: ride?.requester_rides_along === false, userId, onRevoked: onShareRevoked });

  // "Compartir viaje": the phone's share sheet, or the clipboard where there is
  // none. Safari refuses both when the link took too long to create: the link
  // then stays on screen to copy by hand, and the next tap finds it ready (F44).
  const handleShareRide = async () => {
    // Not ride.share_token: a poll that started before "Dejar de compartir" may still carry the revoked link.
    let token = tripShare.shareToken;
    const outcome = await share(async () => {
      setShareProblem(null);
      if (!token) {
        token = await rideService.generateShareToken(rideId);
        fetchRide();
      }
      const url = buildShareUrl(token);
      return shareOrCopy({ title: 'TriciGo', text: rideShareText(t, ride, guest.name, url), copyText: url });
    });
    // The browser answered about a link that was revoked, or replaced, meanwhile: its address does not
    // come back to the screen, and the ride is not shared.
    if (token && tripShare.isOutdated(token)) {
      forgetShare();
      return;
    }
    // A link the browser refused stays on screen to copy by hand, so it counts as shared: without
    // the mark there was no "Dejar de compartir".
    if (token && (wasShared(outcome) || outcome === 'failed')) tripShare.markShared(token);
    if (outcome === 'failed') setShareProblem({ token });
  };

  // The address to copy by hand leaves the screen with its link, also when another device revokes it.
  const shareByHand = shareProblem && !(shareProblem.token && tripShare.isOutdated(shareProblem.token)) ? shareProblem : null;

  const handleFinishResponse = async (confirm: boolean) => {
    if (!ride || ride.id !== rideId || !isFinishAwaitingRider(ride) || finishSubmittingRef.current) return;
    const requestKey = `${ride.id}:${ride.finish_requested_at}`;
    if (dismissedFinishRequests.has(requestKey)) return;
    finishSubmittingRef.current = true;
    setFinishBusy(true);
    setFinishFailed(false);
    try {
      await rideService.respondRideFinish(rideId, confirm);
      // Keep stale polls from bringing back a request already answered locally.
      setDismissedFinishRequests((previous) => new Set([...previous, requestKey]));
      await fetchRide();
    } catch (err: unknown) {
      if (err instanceof AppError && (
        err.code === 'FINISH_RESPONSE_NO_REQUEST'
        || err.code === 'FINISH_RESPONSE_RIDE_NOT_ACTIVE'
        || err.code === 'FINISH_RESPONSE_NOT_YOUR_RIDE'
      )) {
        setDismissedFinishRequests((previous) => new Set([...previous, requestKey]));
        await fetchRide();
      } else {
        setFinishFailed(true);
      }
    } finally {
      finishSubmittingRef.current = false;
      setFinishBusy(false);
    }
  };

  // The driver has no GPS: go on without the map, or cancel for free.
  const answeringGpsRef = useRef(false);
  const answerGps = async (goOn: boolean) => {
    if (answeringGpsRef.current) return;
    answeringGpsRef.current = true;
    setGpsAnswer('sending');
    try {
      await rideService.riderRespondToGpsUnavailable(rideId, goOn);
      await fetchRide();
      setGpsAnswer(null);
    } catch {
      setGpsAnswer('failed');
    } finally {
      answeringGpsRef.current = false;
    }
  };

  const copyDeliveryCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCodeCopy('copied');
    } catch {
      setCodeCopy('failed');
    }
  };
  useEffect(() => {
    if (codeCopy !== 'copied') return;
    const id = setTimeout(() => setCodeCopy(null), 3000);
    return () => clearTimeout(id);
  }, [codeCopy]);

  // Every read of the stops goes through here. One that started before what the page already shows is
  // not shown: it took away a stop just added, which the person could then add, and pay, again.
  const stopReadsRef = useRef({ started: 0, shown: 0 });
  const readWaypoints = useCallback(async () => {
    const reads = stopReadsRef.current;
    const mine = ++reads.started;
    const stops = await rideService.getRideWaypoints(rideId);
    if (mine > reads.shown) {
      reads.shown = mine;
      // The same stops are the same list: nothing is drawn or routed again.
      setWaypoints((shown) => (JSON.stringify(shown) === JSON.stringify(stops) ? shown : stops));
    }
    return stops;
  }, [rideId]);
  const refetchWaypoints = useCallback(() => { readWaypoints().catch(() => {}); }, [readWaypoints]);
  /** What the page knows now is newer than any read on its way. */
  const outdateStopReads = useCallback(() => { stopReadsRef.current.shown = stopReadsRef.current.started; }, []);

  // Add-stop flow (parity con RideActiveView): pick address → estimate the
  // fare delta → confirm → addWaypointToActiveRide → refetch the list.
  // TG-353: the minutes the stop adds as the trip will show them: the server sets the duration from
  // the distance plus the detour with the booking's per-vehicle model (00795), not 25 km/h, and it
  // changes from the minutes the trip shows now, which can be another vehicle's after a service change.
  const extraMinFromKm = (km: number) =>
    (ride ? addedTripMinutes(ride.estimated_distance_m, km * 1000, ride.service_type, ride.estimated_duration_s) : null) ?? 0;

  // A stop is charged: one at a time, also with two taps before the button is drawn as busy.
  const oneStopAtATime = useOneAtATime();

  // The cost of a stop that was given up, or of a ride that takes no more stops, opens nothing when it comes.
  const stopQuoteRef = useRef(0);
  const dropStopQuote = () => {
    stopQuoteRef.current += 1;
    setEstimatingStop(false);
  };

  const handleSelectStop = async (result: { address: string; latitude: number; longitude: number }) => {
    setMaxStopsReached(false);
    setAddStopFailure(null);
    setStopTooFar(null);
    setEstimatingStop(true);
    // The id of its row, the same in every try: one whose answer was lost cannot leave a second stop.
    const id = rideService.newStopId();
    let chooseAnother = false;
    const quote = ++stopQuoteRef.current;
    const dropped = () => quote !== stopQuoteRef.current;
    try {
      const existing = waypoints.map((w) => ({ latitude: w.location.latitude, longitude: w.location.longitude }));
      const { extraDistanceKm, extraFareCup } = await rideService.estimateWaypointAddition(
        rideId, result.latitude, result.longitude, existing,
        ride ? { pickup: ride.pickup_location, dropoff: ride.dropoff_location } : undefined,
      );
      if (dropped()) return;
      setPendingStop({ id, address: result.address, latitude: result.latitude, longitude: result.longitude, extraDistanceKm, extraFareCup, extraDurationMin: extraMinFromKm(extraDistanceKm) });
    } catch (err) {
      if (dropped()) return;
      // TG-397: with this stop the ride is longer than the longest one we do.
      if (isRideTooFarError(err)) {
        setStopTooFar(getErrorMessage(err, t));
        chooseAnother = true;
        return;
      }
      // Fall back to adding without preview rather than blocking the feature —
      // but flag it so the modal says "estimate unavailable" instead of
      // rendering misleading "+$0 / +0.0 km" as if it were real data (the
      // server still charges the actual detour).
      setPendingStop({ id, address: result.address, latitude: result.latitude, longitude: result.longitude, extraDistanceKm: 0, extraFareCup: 0, extraDurationMin: 0, estimateFailed: true });
    } finally {
      if (!dropped()) {
        setEstimatingStop(false);
        setAddStopOpen(chooseAnother);
        setShowStopMap(false);
      }
    }
  };

  const confirmAddStop = () => oneStopAtATime(async () => {
    if (!pendingStop || rideStatusRef.current !== 'in_progress' || !ride) return;
    setAddingStop(true);
    setAddStopFailure(null);
    try {
      await rideService.addWaypointToActiveRide(
        rideId, pendingStop.address, pendingStop.latitude, pendingStop.longitude,
        { pickup: ride.pickup_location, dropoff: ride.dropoff_location }, pendingStop.id,
      );
      setPendingStop(null);
      outdateStopReads();
      setWaypoints((shown) => (shown.some((stop) => stop.id === pendingStop.id) ? shown : [...shown, {
        id: pendingStop.id, ride_id: rideId, address: pendingStop.address, created_at: new Date().toISOString(),
        location: { latitude: pendingStop.latitude, longitude: pendingStop.longitude },
        sort_order: Math.max(0, ...shown.map((stop) => stop.sort_order)) + 1,
      }]));
      refetchWaypoints();
      // The 00341 trigger recomputed rides.estimated_distance_m/duration_s/fare
      // + the estimate snapshot server-side — refetch the ride so the fare card,
      // ETA and progress reflect the stop ("make it part of the trip").
      fetchRide();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String((err as { message?: string } | null)?.message ?? '');
      if (msg === 'MAX_WAYPOINTS_REACHED') {
        setMaxStopsReached(true);
        setPendingStop(null);
      } else if (isRideTooFarError(err)) {
        // TG-397: with the stops the ride has now, which can be more than the preview knew, it is
        // too long. The dialog stays open with the stop chosen and says so.
        setAddStopFailure(getErrorMessage(err, t));
        refetchWaypoints();
      } else {
        // The network or the server: the dialog stays open and says so. If only the answer was lost, the
        // stop is there: the page shows it and there is nothing to try again.
        setAddStopFailure(t('track.add_stop_failed', { defaultValue: 'No se pudo agregar la parada. Intenta de nuevo.' }));
        void readWaypoints().then((stops) => {
          if (!stops.some((stop) => stop.id === pendingStop.id)) return;
          setPendingStop((shown) => (shown?.id === pendingStop.id ? null : shown));
          void fetchRide();
        }, () => { /* the next try looks again */ });
      }
    } finally {
      setAddingStop(false);
    }
  });

  // Receipt download — fetch the receipt data, render the shared HTML5
  // template and open it in a new tab to print/save as PDF (parity con
  // handleDownloadReceipt en RideCompleteView, que usa Print + Share).
  const handleDownloadReceipt = async () => {
    if (downloadingReceipt) return;
    setDownloadingReceipt(true);
    setReceiptFailed(false);
    // Open the tab synchronously inside the click gesture so popup blockers
    // don't kill it after the await.
    const win = typeof window !== 'undefined' ? window.open('', '_blank') : null;
    try {
      const data = await rideService.getReceiptData(rideId, 'passenger');
      const html = generateReceiptHTML({ ...data, pickupAddress: shownAddress(data.pickupAddress), dropoffAddress: shownAddress(data.dropoffAddress) }, i18n.language);
      if (win) {
        win.document.open();
        win.document.write(html);
        win.document.close();
        win.focus();
        setTimeout(() => { try { win.print(); } catch { /* user can print manually */ } }, 500);
      } else {
        // Popup blocked → fall back to a blob download.
        const blob = new Blob([html], { type: 'text/html' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `recibo-tricigo-${rideId.slice(0, 8)}.html`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }
    } catch {
      if (win) win.close();
      setReceiptFailed(true);
    } finally {
      setDownloadingReceipt(false);
    }
  };

  const handleEmailReceipt = async () => {
    if (!userId || sendingEmail) return;
    setSendingEmail(true);
    setReceiptEmailError(null);
    try {
      await notificationService.sendRideReceipt(rideId, 'rider', i18n.language);
      setReceiptEmailed(true);
    } catch (err) {
      // TG-3: "Enviado" only when the receipt went out; otherwise say why, next to the button.
      setReceiptEmailError(rideReceiptErrorReason(err));
    } finally {
      setSendingEmail(false);
    }
  };

  const ratingCardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchRide();
    // BUG-277-web: subscribeToRide is now a no-op that returns { unsubscribe }
    // (the realtime websocket was disabled to free OkHttp pool slots in mobile;
    // web inherits the no-op via the shared `@tricigo/api` package). The
    // polling interval below is the sole source of ride state updates now.
    // We keep the call so future re-enabling is a one-line flip.
    const channel = rideService.subscribeToRide(rideId, (updated) => {
      setRide((prev) => {
        if (!prev) return null;
        return { ...prev, ...updated, pickup_location: prev.pickup_location, dropoff_location: prev.dropoff_location };
      });
    });
    // Match mobile (apps/client/src/hooks/useRide.ts:241): 3s polling.
    // Web was at 10s — that's 3.3x slower at detecting completed status,
    // so the user spent up to 10s on the in-progress screen before the
    // rating screen appeared. Same network cost as mobile, identical UX.
    const TERMINAL = ['completed', 'canceled', 'failed', 'no_driver_found', 'disputed'];
    let ticks = 0;
    const interval = setInterval(() => {
      if (TERMINAL.includes(rideStatusRef.current ?? '')) {
        clearInterval(interval);
        return;
      }
      // A ride that nobody finds is asked for once in a while, not every 3 s. It used to stop here,
      // and a ride found on coming back to the tab was never read again.
      ticks += 1;
      if (notFoundStreakRef.current >= 3 && ticks % 10 !== 0) return;
      fetchRide();
    }, 3_000);
    // Re-fetch immediately when the tab/window comes back into focus —
    // mirrors the AppState 'foreground' listener in mobile useRide.ts:244-248.
    // Without this, a user who switched tabs for 30s would see stale ride
    // state until the next polling tick.
    const onVisible = () => {
      if (!document.hidden && !TERMINAL.includes(rideStatusRef.current ?? '')) {
        fetchRide();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      channel.unsubscribe();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [rideId, fetchRide, attempt]);

  // If the ride stops taking stops (it arrives, or the driver cancels) while the rider has the
  // add-stop sheet / full-screen map / confirm modal open, close it all so a
  // stale "¿Agregar parada?" can't sit over a canceled ride (or fire an
  // addWaypoint on a dead ride).
  useEffect(() => {
    if (ride && ride.status !== 'in_progress') {
      dropStopQuote();
      setAddStopOpen(false);
      setShowStopMap(false);
      setPendingStop(null);
    }
    // The ride ended: the page says how. In every other change the question stays, and says that the ride moved on.
    if (ride && ['completed', 'canceled', 'disputed'].includes(ride.status)) setCancelOpen(false);
  }, [ride?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setDynamicEta(null);
    etaReqIdRef.current += 1;
    etaThrottleRef.current = 0;
    etaWayRef.current = null;
    setTripRoute(null);
    setDriverStuck(false);
    lastMovePosRef.current = null;
    lastMoveAtRef.current = Date.now();
    setDismissedFinishRequests(new Set());
    setAddStopOpen(false);
    setShowStopMap(false);
    setPendingStop(null);
  }, [ride?.driver_id]);

  // Poll nearby vehicles during searching status
  useEffect(() => {
    if (ride?.status !== 'searching') {
      setNearbyVehicles([]);
      return;
    }
    const lat = typeof ride.pickup_location === 'object' ? ride.pickup_location.latitude : 0;
    const lng = typeof ride.pickup_location === 'object' ? ride.pickup_location.longitude : 0;
    if (!lat || !lng) return;

    const fetchNearby = async () => {
      try {
        const vehicles = await nearbyService.findNearbyVehicles({ lat, lng, radiusM: 5000, limit: 20 });
        setNearbyVehicles(vehicles);
      } catch { /* non-critical */ }
    };

    fetchNearby();
    const interval = setInterval(fetchNearby, 5000);
    return () => clearInterval(interval);
  }, [ride?.status, ride?.pickup_location]);

  useEffect(() => {
    if (!ride || ride.ride_mode !== 'cargo') return;
    // Re-fetch on every status transition (not just once): the driver uploads
    // the pickup photo right before starting the trip and the delivery photo
    // right before completing, so keying on status keeps the photos/OTP fresh
    // without polling an extra endpoint every 3s.
    deliveryService.getDeliveryDetails(rideId).then((d) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (d) setDeliveryDetails(d as any);
    }).catch(() => {});
  }, [ride?.ride_mode, ride?.status, rideId]);

  // Dynamic ETA: throttled OSRM route from the driver's live position to the
  // current target. Mirrors the mobile client's useETA (recompute on driver
  // movement, ~30s throttle). Falls back to the static estimate when we have
  // no live position yet.
  const etaThrottleRef = useRef(0);
  const etaWayRef = useRef<string | null>(null);
  // Latest-request-wins guard instead of a cleanup `cancelled` flag: the old
  // cleanup aborted the in-flight route fetch on EVERY re-render (deps included
  // the per-poll `ride` object identity), so the ETA promise was discarded
  // before resolving and the badge almost never appeared — while each aborted
  // attempt still consumed the 30s throttle window.
  const etaReqIdRef = useRef(0);
  const rideStatus = ride?.status;
  // The stops of the trip, in order: all of them, for the planned trip, and the ones the driver has
  // not marked yet, for the minutes left. Texts, so a read that brings the same stops changes nothing.
  const tripStops = useMemo(() => [...waypoints].sort((a, b) => a.sort_order - b.sort_order)
    .flatMap((w) => {
      const at = usablePosition(w.location?.latitude, w.location?.longitude);
      return at ? [{ lat: at.latitude, lng: at.longitude, pending: !w.arrived_at && !w.departed_at }] : [];
    }), [waypoints]);
  const stopsKey = pointsKey(tripStops);
  const pendingStopsKey = pointsKey(tripStops.filter((stop) => stop.pending));
  const pickupLatDep = typeof ride?.pickup_location === 'object' ? ride.pickup_location.latitude : 0;
  const pickupLngDep = typeof ride?.pickup_location === 'object' ? ride.pickup_location.longitude : 0;
  const dropoffLatDep = typeof ride?.dropoff_location === 'object' ? ride.dropoff_location.latitude : 0;
  const dropoffLngDep = typeof ride?.dropoff_location === 'object' ? ride.dropoff_location.longitude : 0;
  useEffect(() => {
    if (!rideStatus || !driverLocation || !driverActive) { etaReqIdRef.current += 1; setDynamicEta(null); return; }
    const now = Date.now();
    const inProgress = rideStatus === 'in_progress';
    const target = inProgress ? { lat: dropoffLatDep, lng: dropoffLngDep } : { lat: pickupLatDep, lng: pickupLngDep };
    if (!target.lat || !target.lng) return;
    // The stops come after the pickup: the way to it goes through none.
    const way = [...(inProgress ? pointsOf(pendingStopsKey) : []), target];
    // Another way (the trip started, a stop was added or left behind) does not wait for the last one's turn.
    if (etaWayRef.current === pointsKey(way) && now - etaThrottleRef.current < 30_000) return;
    etaWayRef.current = pointsKey(way);
    etaThrottleRef.current = now;
    const reqId = ++etaReqIdRef.current;
    routeThrough([{ lat: driverLocation.lat, lng: driverLocation.lng }, ...way])
      .then((r) => { if (etaReqIdRef.current === reqId && r) setDynamicEta({ min: Math.max(1, Math.ceil(r.duration_s / 60)), toDropoff: inProgress }); })
      .catch(() => { /* keep last ETA */ });
  }, [rideStatus, driverLocation, driverActive, pickupLatDep, pickupLngDep, dropoffLatDep, dropoffLngDep, pendingStopsKey]);

  // The planned trip, pickup → stops → dropoff, once it starts: the progress bar projects the driver
  // onto a fixed path (monotonic %). Asked once for each set of stops: the one without a stop just
  // added showed the kilometers of another trip.
  const tripWay = rideStatus === 'in_progress' && pickupLatDep && pickupLngDep && dropoffLatDep && dropoffLngDep
    ? pointsKey([{ lat: pickupLatDep, lng: pickupLngDep }, ...pointsOf(stopsKey), { lat: dropoffLatDep, lng: dropoffLngDep }]) : null;
  useEffect(() => {
    if (!tripWay) return;
    let wanted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const r = await routeThrough(pointsOf(tripWay)).catch(() => null);
      if (!wanted) return;
      // No route: the bar shows no kilometers until one comes.
      if (!r) { timer = setTimeout(ask, 30_000); return; }
      setTripRoute({
        way: tripWay,
        coordinates: r.coordinates.map(([lat, lng]) => ({ latitude: lat, longitude: lng })),
        distanceM: r.distance_m,
      });
    };
    void ask();
    return () => { wanted = false; clearTimeout(timer); };
  }, [tripWay]);

  const progressDriverLocation = useMemo(
    () => (driverLat != null && driverLng != null ? { latitude: driverLat, longitude: driverLng } : null),
    [driverLat, driverLng],
  );
  const plannedTrip = tripRoute && (tripRoute.way === tripWay || !tripWay) ? tripRoute : null;
  const tripProgress = useTripProgress({
    driverLocation: progressDriverLocation,
    routeCoordinates: plannedTrip?.coordinates ?? null,
    totalDistanceM: plannedTrip?.distanceM ?? null,
    // The whole trip: the hook takes the part that is left. dynamicEtaMin already counts from where
    // the driver is, and taking a part of it again showed about half the minutes at half the trip.
    etaMinutes: ride && ride.estimated_duration_s > 0 ? Math.ceil(ride.estimated_duration_s / 60) : null,
    rideStatus: ride?.status ?? null,
  });

  // Driver "stuck" detection — flips on when the driver's coordinates have
  // not changed (>20 m) for 5 minutes while still assigned (parity con el
  // banner "no se ha movido en 5 minutos" de RideActiveView).
  useEffect(() => {
    if (!driverActive || !driverPos.position) {
      lastMovePosRef.current = null;
      lastMoveAtRef.current = Date.now();
      setDriverStuck(false);
      return;
    }
    const { latitude, longitude } = driverPos.position;
    const prev = lastMovePosRef.current;
    const movedM = prev
      ? haversineDistance({ latitude: prev.lat, longitude: prev.lng }, { latitude, longitude })
      : Infinity;
    if (movedM > 20) {
      lastMovePosRef.current = { lat: latitude, lng: longitude };
      lastMoveAtRef.current = Date.now();
      setDriverStuck(false);
    }
  }, [driverActive, driverPos.position]);
  useEffect(() => {
    if (!driverActive) { setDriverStuck(false); return; }
    const id = setInterval(() => {
      setDriverStuck(lastMovePosRef.current != null && Date.now() - lastMoveAtRef.current > 5 * 60_000);
    }, 15_000);
    return () => clearInterval(id);
  }, [driverActive]);

  // Fetch waypoints while the ride is active (parity con RideActiveView).
  // Re-runs on each status change; confirmAddStop also refetches immediately.
  useEffect(() => {
    if (!ride) return;
    const active = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'].includes(ride.status);
    if (!active) { outdateStopReads(); setWaypoints([]); return; }
    refetchWaypoints();
    // Realtime says when a stop changes, and it can be down: the driver goes by a stop, or the app
    // adds one, and this page kept the ones of the start of the trip.
    const id = setInterval(() => { if (!document.hidden) refetchWaypoints(); }, STOPS_READ_MS);
    return () => clearInterval(id);
  }, [ride?.id, ride?.status, refetchWaypoints, outdateStopReads]);

  // Realtime: re-fetch the waypoint list when the rider adds a stop or the
  // driver arrives/departs one, so the map re-threads the route live (parity
  // con RideActiveView — payloads carry GEOGRAPHY hex, so re-fetch via RPC).
  useEffect(() => {
    if (!ride?.id) return;
    const active = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'].includes(ride.status);
    if (!active) return;
    const channel = rideService.subscribeToWaypoints(rideId, refetchWaypoints, refetchWaypoints);
    return () => { getSupabaseClient().removeChannel(channel); };
  }, [ride?.id, ride?.status, rideId, refetchWaypoints]);

  // "Llegó seguro": el SMS a contactos auto_share lo envía el servidor
  // (trigger trg_notify_trusted_contacts_complete, mig 00473). El path
  // client-side anterior siempre daba 401 (send-sms es service-role-only).

  // Recordatorio de calificación (versión liviana — el form ya está visible):
  // si sigue sin calificar 5 min después de completar, mostramos un banner que
  // hace scroll al rating. Sin notificación local (no aplica en web).
  useEffect(() => {
    if (!canRate) {
      setShowRatingReminder(false);
      return;
    }
    const timer = setTimeout(() => setShowRatingReminder(true), 5 * 60_000);
    return () => clearTimeout(timer);
  }, [canRate]);

  // Moto Deportiva did not answer: cancel (free while searching) and go back to /book with the same
  // trip and the regular moto preselected.
  const switchToMoto = async () => {
    if (!ride || switchingToMoto) return;
    setSwitchingToMoto(true);
    setSwitchFailed(false);
    try {
      const canceled = await rideService.cancelRide(rideId, userId ?? undefined, 'moto_deportiva_fallback', {
        status: ride.status, driver_id: ride.driver_id, driver_redispatch_at: ride.driver_redispatch_at ?? null,
      });
      trackRideCanceled(rideId, 'moto_deportiva_fallback', canceled?.ratingImpact);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'RIDE_CANCEL_VERSION_CHANGED') {
        setSwitchingToMoto(false);
        await fetchRide();
        return;
      }
      // Already closed server-side is fine; any other failure keeps the rider here (the ride may
      // still be searching) and says so.
      if (code !== 'RIDE_ALREADY_CLOSED') {
        setSwitchFailed(true);
        setSwitchingToMoto(false);
        return;
      }
    }
    try {
      const toPreset = (loc: unknown, address: string | null | undefined) => {
        const l = loc as { latitude?: number; longitude?: number } | null;
        return l && typeof l.latitude === 'number' && typeof l.longitude === 'number'
          ? { label: address ?? '', address: address ?? '', latitude: l.latitude, longitude: l.longitude }
          : undefined;
      };
      sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
        pickup: toPreset(ride.pickup_location, ride.pickup_address),
        dropoff: toPreset(ride.dropoff_location, ride.dropoff_address),
        serviceType: 'moto_standard',
        // The page never knew the passenger's phone: /book asks for it again.
        guest: guest.isGuest ? { owner: userId, name: guest.name ?? '' } : undefined,
      }));
    } catch { /* storage unavailable: book opens empty */ }
    router.push('/book');
  };

  // Auth gate: nothing of the ride before the session is known (BUG-004 fix).
  if (authLoading || !userId) return <TrackLoading>{t('common:loading', { defaultValue: 'Cargando...' })}</TrackLoading>;
  if (loading) return <TrackLoading>{t('track.loading_trip_data', { defaultValue: 'Cargando datos del viaje...' })}</TrackLoading>;
  if (error || !ride) {
    return (
      <TrackUnavailable
        message={error === 'error_loading'
          ? t('track.error_loading', { defaultValue: 'Error al cargar el viaje.' })
          : t('track.not_found', { defaultValue: 'Viaje no encontrado.' })}
        onRetry={error === 'error_loading' ? retryLoad : undefined}
        back={t('rides.back_home', { defaultValue: 'Volver al inicio' })}
      />
    );
  }

  const isDelivery = ride.ride_mode === 'cargo';
  const isRequester = userId === ride.customer_id;
  // Who books for someone else is not picked up and arrives nowhere (TG-10).
  const reader: TrackReader = guest.isGuest ? { kind: 'requester', passenger: guest.name } : { kind: 'rider' };
  const isCanceled = ride.status === 'canceled';
  // TG-98: a code the server or an app stored becomes a sentence; never print it raw.
  const cancelReason = isCanceled ? cancellationReasonText(ride.cancellation_reason, t, ride) : null;
  const isDisputed = ride.status === 'disputed';
  const isCompleted = ride.status === 'completed';
  const isTerminal = isCanceled || isDisputed || isCompleted;
  // TG-123: "charged" only for a ride that was charged; TG-36: and what the price is made of.
  const fare = rideFareBreakdown(ride, fareRecord);
  const splitFare = settledSplitFare(ride, splitRows ?? []);
  // The wallet and cash the requester paid: with invitees, their own part only (TG-111).
  const ownPayment = fare.kind === 'charged' && ride.payment_method === 'mixed'
    ? requesterOwnPayment(ride, splitRows ?? null)
    : null;

  const pickupLat = typeof ride.pickup_location === 'object' ? ride.pickup_location.latitude : 0;
  const pickupLng = typeof ride.pickup_location === 'object' ? ride.pickup_location.longitude : 0;
  const dropoffLat = typeof ride.dropoff_location === 'object' ? ride.dropoff_location.latitude : 0;
  const dropoffLng = typeof ride.dropoff_location === 'object' ? ride.dropoff_location.longitude : 0;

  // The driver is some 300 m from the pickup, or from the destination (parity with the app's
  // ProximityBanner).
  const PROXIMITY_THRESHOLD_M = 300;
  const driverNear = (lat: number, lng: number) => !!driverLocation
    && haversineDistance({ latitude: driverLocation.lat, longitude: driverLocation.lng }, { latitude: lat, longitude: lng }) < PROXIMITY_THRESHOLD_M;
  const showArrivingPickup = ['accepted', 'driver_en_route'].includes(ride.status) && driverNear(pickupLat, pickupLng);
  const showApproachingDropoff = ride.status === 'in_progress' && driverNear(dropoffLat, dropoffLng);

  const tripMinutesLeft = dynamicEtaMin ?? (tripProgress.distanceRemainingM > 0 ? tripProgress.etaMinutes : null);
  // One count for the whole search, the app's: the drivers with a live offer, or the ones with the
  // card open when that is all that is known yet.
  const driverCount = searchingDriverCount({ pendingOfferCount, reviewingDriverCount: searchingDrivers.length });
  const statusDetail = ride.status === 'searching'
    ? driverCount > 0 ? t('track.drivers_reviewing', { count: driverCount })
      : searchRound > 0 ? t('track.search_expanding', { defaultValue: 'Ampliando la búsqueda…' })
      : nearbyVehicles.length > 0 ? t('track.drivers_nearby', { count: nearbyVehicles.length, defaultValue: '{{count}} conductores cerca' })
      : t('rider:searching.no_drivers_yet', { defaultValue: 'Buscando conductores cercanos...' })
    // Minutes measured from the driver's position, and to where (D06). Without a position there
    // are none.
    : ride.status === 'in_progress' ? [
      tripMinutesLeft ? t('track.eta_dropoff', { min: tripMinutesLeft }) : null,
      tripProgress.distanceRemainingM > 0 ? `${tripProgress.distanceRemainingKm} km` : null,
    ].filter(Boolean).join(' · ')
    : dynamicEtaMin != null && ['accepted', 'driver_en_route'].includes(ride.status) ? t('track.eta_pickup', { min: dynamicEtaMin })
    : null;

  const paymentLabel = {
    cash: t('rides.payment_cash', { defaultValue: 'Efectivo' }),
    tricicoin: t('rides.payment_tricicoin', { defaultValue: 'TriciCoin' }),
    mixed: t('rides.payment_mixed', { defaultValue: 'Mixto' }),
    corporate: t('rides.payment_corporate', { defaultValue: 'Corporativo' }),
  }[ride.payment_method as string];

  const rideNow: RideCancelExpectation = { status: ride.status, driver_id: ride.driver_id, driver_redispatch_at: ride.driver_redispatch_at ?? null };
  const finishRequest = !isTerminal && isFinishAwaitingRider(ride) && !dismissedFinishRequests.has(`${ride.id}:${ride.finish_requested_at}`);
  const signalLost = driverActive && (driverStuck || driverPos.isStale || !driverPos.position);
  const otp = !isTerminal ? deliveryDetails?.delivery_otp : null;

  return (
    <main className="track-page">
      <MapThemeStyle />
      <div className="track-layout">
        <div className="track-map-hero">
          <TrackingMap
            pickupLat={pickupLat}
            pickupLng={pickupLng}
            dropoffLat={dropoffLat}
            dropoffLng={dropoffLng}
            driverLat={driverLocation?.lat}
            driverLng={driverLocation?.lng}
            driverHeading={driverLocation ? driverPos.position?.heading ?? undefined : undefined}
            // The ride does not say its driver's vehicle (vehicle_type comes empty): its service does.
            vehicleType={rideDriverMarkerType(ride.service_type, ride.vehicle_type) ?? serviceMarkerType(ride.service_type)}
            etaMinutes={dynamicEtaMin}
            nearbyVehicles={nearbyVehicles}
            waypoints={waypoints.map((w) => ({
              latitude: w.location.latitude,
              longitude: w.location.longitude,
              sort_order: w.sort_order,
              arrived_at: w.arrived_at ?? null,
              departed_at: w.departed_at ?? null,
            }))}
            rideStatus={ride.status}
            style={{ width: '100%', height: '100%', borderRadius: 0 }}
          />
        </div>

        <TrackPanel>
          {/* The SOS floats over the map (track.css), and joins this line when the sheet covers it. */}
          <div className="track-top">
            <Link href="/" className="track-back-link"><BackIcon size={16} /> {t('rides.back_home', { defaultValue: 'Volver al inicio' })}</Link>
            {/* Always here: the ride can move on, or lose its driver, with the question open. */}
            <SosButton available={driverOnMap} ride={ride} userId={userId} driverLocation={driverLocation} onOutcome={setSosOutcome} />
          </div>
          <div>
            <h1 className="track-panel-title">
              {isDelivery
                ? t('track.title_delivery', { defaultValue: 'Seguimiento de envío' })
                : t('track.title', { defaultValue: 'Seguimiento de viaje' })}
            </h1>
            {guest.isGuest && (
              <p className="track-panel-subtitle">{guest.name ? t('guest_ride.ride_for', { name: guest.name }) : t('guest_ride.guest_ride')}</p>
            )}
          </div>

          {sosOutcome && (
            <TrackNotice tone={sosOutcome.ok ? 'success' : 'danger'} role={sosOutcome.ok ? 'status' : 'alert'} title={sosOutcome.text} />
          )}

          {/* A canceled or disputed ride says it here, once (I25). */}
          {isCanceled || isDisputed ? (
            <section className="track-card track-ended" data-tone={isDisputed ? 'warning' : undefined}>
              {isDisputed ? <AlertIcon size={24} /> : <CloseCircleIcon size={24} />}
              <div>
                <h2 className="track-status-title">
                  {isDisputed ? t('track.disputed', { defaultValue: 'Viaje en disputa' })
                    : isDelivery ? t('rider:delivery_trip.rider_canceled_title')
                    : t('track.canceled', { defaultValue: 'Viaje cancelado' })}
                </h2>
                {cancelReason && <p className="track-text">{cancelReason}</p>}
              </div>
            </section>
          ) : (
            <RideStatusCard status={ride.status} reader={reader} delivery={isDelivery} detail={statusDetail}>
              {tripProgress.distanceRemainingM > 0 && (
                <div className="track-progress" aria-hidden="true"><span style={{ width: `${tripProgress.progressPercent}%` }} /></div>
              )}
            </RideStatusCard>
          )}
          {isCanceled && isRequester && (
            <Link href="/book" className="track-btn track-btn--primary track-btn--block">{t('guest_ride.book_another')}</Link>
          )}

          {/* ── What waits for an answer, before anything else ── */}

          {/* The driver says that the ride ended. */}
          {finishRequest && (
            <TrackNotice
              role="alert"
              title={!guest.isGuest ? t('track.finish_title', { defaultValue: '¿Llegaste a tu destino?' })
                : guest.name ? t('track.finish_title_guest', { name: guest.name })
                : t('track.finish_title_ride')}
              actions={(
                <>
                  <button type="button" className="track-btn track-btn--primary" disabled={finishBusy} onClick={() => { void handleFinishResponse(true); }}>
                    {guest.isGuest ? t('guest_ride.destination_yes') : t('track.finish_yes', { defaultValue: 'Sí, llegué' })}
                  </button>
                  <button type="button" className="track-btn" disabled={finishBusy} onClick={() => { void handleFinishResponse(false); }}>
                    {t('track.finish_no', { defaultValue: 'No, todavía no' })}
                  </button>
                </>
              )}
            >
              <p>
                {t('track.finish_body', {
                  driverName: ride.driver_name ?? t('track.finish_driver_fallback', { defaultValue: 'El conductor' }),
                  amount: formatCUP(riderChargedTotal(ride)),
                  defaultValue: '{{driverName}} dice que el viaje terminó. Si confirmas, se cobran {{amount}}, más la espera si la hubo.',
                })}
              </p>
              {finishFailed && <p role="alert" className="track-error">{t('track.finish_error', { defaultValue: 'No se pudo enviar tu respuesta. Prueba de nuevo.' })}</p>}
            </TrackNotice>
          )}

          {/* The driver says they arrived and the GPS places them away from the point (BUG-244). */}
          <ArrivalRequestCard
            ride={ride}
            rideId={rideId}
            passenger={guest.name}
            onAnswer={(result) => setRide((held) => (held ? rideWithArrivalAnswer(held, result) : held))}
            refresh={fetchRide}
          />

          {/* The driver has no GPS: go on without the map, or cancel for free. */}
          {ride.driver_gps_status === 'unavailable' && driverActive && (
            <TrackNotice
              tone="warning"
              role="alert"
              title={t('track.gps_unavailable_title', { defaultValue: 'El GPS del conductor no está disponible' })}
              actions={(
                <>
                  <button type="button" className="track-btn track-btn--primary" disabled={gpsAnswer === 'sending'} onClick={() => { void answerGps(true); }}>
                    {t('track.gps_continue', { defaultValue: 'Continuar igual' })}
                  </button>
                  <button type="button" className="track-btn track-btn--quiet-danger" disabled={gpsAnswer === 'sending'} onClick={() => { void answerGps(false); }}>
                    {t('track.gps_cancel_free', { defaultValue: 'Cancelar sin cargo' })}
                  </button>
                </>
              )}
            >
              <p>{t('track.gps_unavailable_body', { defaultValue: 'No podremos mostrar su ubicación en vivo. ¿Continuar igual o cancelar sin cargo?' })}</p>
              {gpsAnswer === 'failed' && <p role="alert" className="track-error">{t('track.gps_answer_failed')}</p>}
            </TrackNotice>
          )}

          {/* ── While it searches ── */}
          {ride.status === 'searching' && !ride.driver_id && ride.driver_redispatch_at && (
            <TrackNotice role="status" title={t('rider:ride.driver_redispatch_notice')} />
          )}
          {ride.status === 'searching' && isRequester && shouldOfferMotoFallback({
            serviceType: ride.service_type,
            status: ride.status,
            elapsedSeconds: searchElapsedSeconds(ride, nowMs) ?? 0,
          }) && (
            <TrackNotice
              role="status"
              title={t('moto_deportiva.fallback_title', { defaultValue: 'La Moto Deportiva no respondió' })}
              actions={(
                <button type="button" className="track-btn track-btn--primary" disabled={switchingToMoto} onClick={() => { void switchToMoto(); }}>
                  {t('moto_deportiva.fallback_cta', { defaultValue: 'Cambiar a Moto' })}
                </button>
              )}
            >
              <p>{t('moto_deportiva.fallback_body', { defaultValue: 'Puedes pedir una Moto normal con el mismo destino.' })}</p>
              {switchFailed && <p role="alert" className="track-error">{t('track.cancel_failed', { defaultValue: 'No se pudo cancelar el viaje. Verifica tu conexión e intenta de nuevo.' })}</p>}
            </TrackNotice>
          )}
          {/* Support-assisted matching (00628): a type change support proposed, and "Pedir ayuda". */}
          {ride.status === 'searching' && isRequester && (
            <SupportHelpCard
              rideId={ride.id}
              pickupAddress={ride.pickup_address ?? null}
              dropoffAddress={ride.dropoff_address ?? null}
              startedAtMs={searchStartedAtMs(ride) ?? Number.NaN}
              sharedRide={!!ride.shared_ride}
              reviewingDriverCount={searchingDrivers.length}
              onChanged={fetchRide}
            />
          )}
          {ride.status === 'searching' && isRequester && (
            <FareRaiseCard key={ride.id} ride={ride} onRaised={fetchRide} />
          )}

          {/* ── News of the driver ── */}
          {(showArrivingPickup || showApproachingDropoff) && (
            <TrackNotice
              tone="success"
              role="status"
              title={showArrivingPickup ? t('track.driver_arriving', { defaultValue: 'El conductor está llegando al punto de recogida' })
                : isDelivery ? t('rider:delivery_trip.approaching_destination_title')
                : !guest.isGuest ? t('track.approaching_dest', { defaultValue: 'Estás llegando a tu destino' })
                : guest.name ? t('track.approaching_dest_guest', { name: guest.name })
                : t('track.approaching_dest_ride')}
            />
          )}
          {/* One notice about the position: stuck, then old, then none yet (as the app). */}
          {signalLost && (
            <TrackNotice
              tone="warning"
              role="status"
              title={driverStuck
                ? t('track.driver_not_moving', { defaultValue: 'El conductor no se ha movido en 5 minutos.' })
                : !driverPos.position
                  ? t('track.waiting_driver_location', { defaultValue: 'Esperando la ubicación del conductor...' })
                  : t('track.signal_stale', { defaultValue: 'La señal del conductor está intermitente. Mostrando su última ubicación conocida.' })}
            >
              {driverPos.seenAt != null && (driverStuck || driverPos.isStale) && (
                <p>{t('track.last_seen', { time: formatTimeAgo(driverPos.seenAt, t), defaultValue: 'Visto {{time}}' })}</p>
              )}
            </TrackNotice>
          )}

          {/* ── When it is over ── */}

          {/* Five minutes after the end, if the ride is still not rated. */}
          {showRatingReminder && canRate && (
            <TrackNotice
              role="status"
              title={t('track.rating_reminder', { defaultValue: 'No olvides calificar el viaje' })}
              actions={(
                <button
                  type="button"
                  className="track-btn"
                  onClick={() => { ratingCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); setShowRatingReminder(false); }}
                >
                  {t('track.rate_now', { defaultValue: 'Calificar' })}
                </button>
              )}
            />
          )}
          {isCompleted && ride.driver_user_id && isRequester && (
            <div ref={ratingCardRef} className="track-rating">
              <RateDriverCard
                className="track-card"
                rideId={ride.id}
                reviewerId={userId}
                driverUserId={ride.driver_user_id}
                driverName={ride.driver_name}
                delivery={isDelivery}
                guest={guest.isGuest ? { name: guest.name } : null}
                onCanRate={setCanRate}
              />
            </div>
          )}
          {/* A tip after the ride, as in the app: not in cash, and once. */}
          {isCompleted && ride.payment_method !== 'cash' && !ride.tip_amount && (
            <TipFlow rideId={ride.id} userId={userId} fareCup={ride.final_fare_cup ?? ride.estimated_fare_cup ?? 0} onTipSubmitted={fetchRide} />
          )}

          {/* ── Who drives, and how to reach them ── */}
          {ride.driver_name && (
            <DriverCard
              label={guest.isGuest || isDelivery ? t('track.driver') : t('track.your_driver', { defaultValue: 'Tu conductor' })}
              name={ride.driver_name}
              avatarUrl={ride.driver_avatar_url}
              rating={ride.driver_rating}
              vehicle={[ride.vehicle_color, ride.vehicle_make, ride.vehicle_model]}
              plate={ride.vehicle_plate}
              profileHref={ride.driver_user_id ? `/driver-profile/${ride.driver_user_id}` : null}
            >
              {!isTerminal && (driverActive || ride.driver_phone) && (
                <div className="track-contact">
                  {ride.driver_phone && (
                    <a href={`tel:${ride.driver_phone.replace(/[^+0-9]/g, '')}`}><PhoneIcon /> {t('rider:ride.call_driver')}</a>
                  )}
                  {driverActive && (
                    <Link href={`/chat/${ride.id}`} onClick={() => markChatRead()}>
                      <ChatIcon /> {t('track.chat', { defaultValue: 'Mensajes' })}
                      {unreadChatCount > 0 && (
                        <>
                          <span className="track-unread" aria-hidden="true">{unreadChatCount > 9 ? '9+' : unreadChatCount}</span>
                          <span className="sr-only">, {t('track.unread_messages', { count: unreadChatCount })}</span>
                        </>
                      )}
                    </Link>
                  )}
                  {ride.driver_phone && (
                    <a href={`https://wa.me/${ride.driver_phone.replace(/[^0-9]/g, '')}`} target="_blank" rel="noopener noreferrer"><WhatsAppIcon /> WhatsApp</a>
                  )}
                </div>
              )}
            </DriverCard>
          )}

          {/* ── The package ── */}
          {isDelivery && deliveryDetails && (
            <section className="track-card">
              <div className="track-row">
                <h2 className="track-card-title">{t('book.delivery_title', { defaultValue: 'Detalles del envío' })}</h2>
                {deliveryDetails.client_accompanies && <strong>{t('track.delivery_accompanying', { defaultValue: 'Acompañando' })}</strong>}
              </div>
              {/* The 4 digits the driver asks for at the door: the sender gives them to whoever receives. */}
              {otp && (
                <>
                  <button type="button" className="track-otp" onClick={() => { void copyDeliveryCode(otp); }}>
                    <span>{t('track.delivery_code_for_recipient', { defaultValue: 'Código para el destinatario' })}</span>
                    <strong>{otp}</strong>
                    <span>{codeCopy === 'copied' ? t('track.code_copied') : t('track.delivery_code_hint', { defaultValue: 'El conductor lo pedirá al entregar · toca para copiar' })}</span>
                  </button>
                  <p role="status" className={codeCopy === 'failed' ? 'track-error' : 'sr-only'}>
                    {codeCopy === 'failed' ? t('track.code_copy_failed') : codeCopy === 'copied' ? t('track.code_copied') : ''}
                  </p>
                </>
              )}
              {/* The link and the code in one message for the recipient (TG-18, point 3). */}
              {otp && tripShare.shareToken && (
                <DeliveryShareButton shareToken={tripShare.shareToken} otp={otp} onShared={tripShare.markShared} />
              )}
              <div className="track-package">
                {deliveryDetails.recipient_name && (
                  <p className="track-row"><span>{t('track.recipient', { defaultValue: 'Destinatario' })}</span><strong>{deliveryDetails.recipient_name}</strong></p>
                )}
                {deliveryDetails.recipient_phone && (
                  <p className="track-row"><span>{t('rider:delivery.recipient_phone', { defaultValue: 'Teléfono' })}</span><strong>{formatPhoneForDisplay(deliveryDetails.recipient_phone)}</strong></p>
                )}
                {deliveryDetails.package_description && (
                  <p className="track-row"><span>{t('track.package', { defaultValue: 'Paquete' })}</span><strong>{deliveryDetails.package_description}</strong></p>
                )}
                {(deliveryDetails.package_category || deliveryDetails.estimated_weight_kg) && (
                  <p className="track-text">
                    {[
                      deliveryDetails.package_category && t(`book.category_${deliveryDetails.package_category}`, { defaultValue: deliveryDetails.package_category.replace(/_/g, ' ') }),
                      deliveryDetails.estimated_weight_kg && `${deliveryDetails.estimated_weight_kg} kg`,
                    ].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
              {(deliveryDetails.pickup_photo_url || deliveryDetails.delivery_photo_url) && (
                <div className="track-photos">
                  {deliveryDetails.pickup_photo_url && (
                    <figure>
                      <figcaption className="track-label">{t('track.photo_pickup', { defaultValue: 'Foto recogida' })}</figcaption>
                      <img src={deliveryDetails.pickup_photo_url} alt={t('track.photo_pickup', { defaultValue: 'Foto recogida' })} />
                    </figure>
                  )}
                  {deliveryDetails.delivery_photo_url && (
                    <figure>
                      <figcaption className="track-label">{t('track.photo_delivery', { defaultValue: 'Foto entrega' })}</figcaption>
                      <img src={deliveryDetails.delivery_photo_url} alt={t('track.photo_delivery', { defaultValue: 'Foto entrega' })} />
                    </figure>
                  )}
                </div>
              )}
            </section>
          )}

          <RouteCard from={shownAddress(ride.pickup_address)} to={shownAddress(ride.dropoff_address)} />

          {/* The stops, and adding one during the ride: at most 3, as in the app. */}
          {(waypoints.length > 0 || ride.status === 'in_progress') && !isTerminal && (
            <section className="track-card">
              <div className="track-row">
                <h2 className="track-card-title">{t('track.stops', { defaultValue: 'Paradas' })}</h2>
                {waypoints.length > 0 && <span>{waypoints.length}/3</span>}
              </div>
              {waypoints.length > 0 && (
                <ol className="track-stops">
                  {[...waypoints].sort((a, b) => a.sort_order - b.sort_order).map((wp, idx) => (
                    <li key={wp.id} data-done={wp.departed_at ? '' : undefined}>
                      <span className="track-stops-number" aria-hidden="true">{wp.departed_at ? <CheckIcon size={14} /> : idx + 1}</span>
                      <span>
                        {shownAddress(wp.address)}
                        {wp.arrived_at && !wp.departed_at && <strong> · {t('track.stop_current', { defaultValue: 'Actual' })}</strong>}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              {ride.status === 'in_progress' && waypoints.length < 3 && (!addStopOpen ? (
                <div className="track-buttons">
                  <button type="button" className="track-btn" onClick={() => { setAddStopOpen(true); setMaxStopsReached(false); setStopTooFar(null); }}>
                    <PlusIcon size={18} /> {t('track.add_stop', { defaultValue: 'Agregar parada' })}
                  </button>
                </div>
              ) : (
                <div style={{ marginTop: '0.75rem' }}>
                  <AddressAutocomplete
                    placeholder={t('track.search_address', { defaultValue: 'Buscar dirección...' })}
                    mapboxToken={mapboxToken}
                    proximity={{ latitude: pickupLat, longitude: pickupLng }}
                    onSelect={handleSelectStop}
                  />
                  <p role="status" className={estimatingStop ? 'track-text' : 'sr-only'}>
                    {estimatingStop ? t('track.estimating_stop', { defaultValue: 'Calculando costo adicional...' }) : ''}
                  </p>
                  {stopTooFar && <p role="alert" className="track-error" style={{ marginTop: '0.5rem' }}>{stopTooFar}</p>}
                  <div className="track-buttons">
                    <button type="button" className="track-btn" onClick={() => setShowStopMap(true)}>
                      <PinIcon size={18} /> {t('track.pick_on_map', { defaultValue: 'Marcar en el mapa' })}
                    </button>
                    <button type="button" className="track-btn" onClick={() => { dropStopQuote(); setAddStopOpen(false); }}>
                      {t('common.cancel', { defaultValue: 'Cancelar' })}
                    </button>
                  </div>
                </div>
              ))}
              {maxStopsReached && (
                <p role="alert" className="track-error" style={{ marginTop: '0.75rem' }}>{t('track.max_stops', { defaultValue: 'Máximo de paradas alcanzado' })}</p>
              )}
            </section>
          )}

          {/* ── The price ── */}
          <section className="track-card">
            <div className="track-fare">
              <span className="track-fare-label">
                {fare.kind === 'not_charged' ? t('common:ride_charge.not_charged')
                  : fare.kind === 'cancellation_fee' ? t('common:ride_charge.cancellation_fee')
                  : splitFare ? t('rider:ride.split_your_share')
                  : fare.kind === 'charged' && ride.is_split ? t('rider:ride.split_ride_total')
                  : fare.kind === 'charged' ? t('common:fare_detail.total_charged')
                  : t('common:fare_detail.total_estimated')}
              </span>
              {/* The charged amount includes the tip (parity with rides/[id]). */}
              {fare.kind !== 'not_charged' && (
                <span className="track-fare-amount" aria-live="polite">{formatCUP(splitFare?.requesterTrc ?? fare.totalCup)}</span>
              )}
            </div>
            {splitFare && (
              <p className="track-row"><span>{t('rider:ride.split_ride_total')}</span><strong>{formatCUP(fare.totalCup)}</strong></p>
            )}
            {fare.kind === 'charged' && splitRows && <SplitChargeRows splits={splitRows} />}
            {/* TG-36: what the price is made of and why, in the words of the receipt. */}
            <FareLines fare={fare} />
            {/* How it is paid, and by whom when the ride is for someone else: in cash, the driver asks
                whoever travels for it. */}
            {!isTerminal && paymentLabel && (
              <p className="track-row"><span>{t('book.payment_method', { defaultValue: 'Método de pago' })}</span><strong>{paymentLabel}</strong></p>
            )}
            {!isTerminal && guest.isGuest && ride.payment_method === 'cash' && (
              <p className="track-text">{t('guest_ride.payer_cash', { price: formatCUP(riderExpectedFareCup(ride)) })}</p>
            )}
            {/* Wallet and cash: the server fixes them when it charges, so before there is nothing to
                split. On a split ride it is what the requester paid, without the guests' cash. */}
            {ownPayment && (
              <p className="track-text">
                {t('rider:ride.paid_mixed', { wallet: formatCUP(ownPayment.walletCup), cash: formatCUP(ownPayment.cashCup) })}
              </p>
            )}
            {/* Distance and time of the ride that was made. The distance is capped at 1.3 times the
                estimate (or 100 km), so a corrupt GPS sample never shows "24.000 km" (BUG-291). */}
            {isCompleted && ride.actual_distance_m != null && (() => {
              const HARD_CEILING_M = 100_000;
              const estM = ride.estimated_distance_m ?? 0;
              const capM = estM > 0 ? Math.min(estM * 1.3, HARD_CEILING_M) : HARD_CEILING_M;
              const km = (Math.min(ride.actual_distance_m, capM) / 1000).toFixed(1);
              return <p className="track-text">{[`${km} km`, ride.actual_duration_s ? `${Math.round(ride.actual_duration_s / 60)} min` : null].filter(Boolean).join(' · ')}</p>;
            })()}
          </section>

          {/* Splitting the fare: only the requester of the ride, once there is a driver (I25). */}
          {ride.requester_rides_along !== false && !isTerminal && isRequester && (canInvite || !!splitRows?.length) && (
            <FareSplitCard
              key={ride.id}
              rideId={ride.id}
              rideStatus={ride.status}
              userId={userId}
              estimatedFareTrc={riderExpectedFareTrc(ride) ?? riderExpectedFareCup(ride)}
              canInvite={canInvite}
              splits={splitRows ?? []}
              reload={reloadSplits}
            />
          )}

          {/* The receipt: printable HTML (to PDF), or by email. */}
          {isCompleted && (
            <section className="track-card">
              <h2 className="track-card-title">{t('track.receipt_title', { defaultValue: 'Recibo del viaje' })}</h2>
              <div className="track-buttons">
                <button type="button" className="track-btn" onClick={handleDownloadReceipt} disabled={downloadingReceipt}>
                  <ReceiptIcon size={18} /> {downloadingReceipt ? t('track.receipt_generating', { defaultValue: 'Generando...' }) : t('track.receipt_download', { defaultValue: 'Descargar recibo' })}
                </button>
                <button type="button" className="track-btn" onClick={handleEmailReceipt} disabled={sendingEmail || receiptEmailed}>
                  {receiptEmailed
                    ? <><CheckIcon size={18} /> {t('track.receipt_emailed', { defaultValue: 'Enviado' })}</>
                    : <><MailIcon size={18} /> {sendingEmail ? t('track.receipt_sending', { defaultValue: 'Enviando...' }) : t('track.receipt_email', { defaultValue: 'Enviar por email' })}</>}
                </button>
              </div>
              {receiptFailed && (
                <p role="alert" className="track-error" style={{ marginTop: '0.75rem' }}>
                  {t('track.receipt_error', { defaultValue: 'No se pudo generar el recibo. Prueba de nuevo en un momento.' })}
                </p>
              )}
              {receiptEmailError && (
                <p role="alert" data-testid="receipt-email-error" className="track-error" style={{ marginTop: '0.75rem' }}>
                  {receiptEmailError === 'no_proven_email'
                    ? t('track.receipt_email_no_proven', { defaultValue: 'Confirma tu correo para recibir el recibo.' })
                    : receiptEmailError === 'rate_limited'
                      ? t('track.receipt_email_rate_limited', { defaultValue: 'Ya pediste varios recibos. Espera un rato y vuelve a intentarlo.' })
                      : t('track.receipt_email_failed', { defaultValue: 'No se pudo enviar el recibo' })}
                </p>
              )}
            </section>
          )}

          {/* ── Sharing and canceling ── */}
          {!isTerminal && (
            <div className="track-actions">
              <button type="button" className="track-btn" disabled={sharing} onClick={() => { void handleShareRide(); }}>
                {shareOutcome === 'copied'
                  ? <><CheckIcon size={18} /> {t('track.share_link_copied')}</>
                  : <><LinkIcon size={18} /> {sharing ? t('track.share_generating') : isDelivery ? t('rider:delivery_trip.share_trip') : t('track.share_ride')}</>}
              </button>
              <p role="status" className="sr-only">{shareOutcome === 'copied' ? t('track.share_link_copied') : ''}</p>
              {shareByHand && (
                <div role="alert" className="track-text">
                  {shareByHand.token ? (
                    <>
                      {t('track.share_link_manual')}
                      <p style={{ marginTop: '0.375rem', userSelect: 'all', overflowWrap: 'anywhere', fontWeight: 600, color: 'var(--text-primary)' }}>{buildShareUrl(shareByHand.token)}</p>
                    </>
                  ) : t('track.share_link_failed')}
                </div>
              )}
              <TripShareStatus shared={tripShare.tripShared} guestRide={guest.isGuest} revoking={tripShare.revoking} onRevoke={tripShare.revoke} />
              {/* Also with the driver at the pickup: the server takes it and the app offers it. */}
              {CANCELABLE_STATUSES.includes(ride.status) && (
                <button
                  type="button"
                  className="track-btn track-btn--quiet-danger"
                  onClick={() => {
                    setCancelExpectation(rideNow);
                    setCancelOpen(true);
                  }}
                >
                  {isDelivery ? t('rider:delivery_trip.cancel') : t('rider:ride.cancel_ride')}
                </button>
              )}
            </div>
          )}

          <div className="track-live">
            {!isTerminal && (
              <span role="status">
                {failedReads < 2 && <span className="track-live-dot" aria-hidden="true" />}
                {failedReads < 2 ? t('track.live_updates', { defaultValue: 'Actualizando en tiempo real' }) : t('track.live_stale')}
              </span>
            )}
            <span>{t('track.ride_code', { code: rideShortCode(ride.id) })}</span>
          </div>
        </TrackPanel>
      </div>

      {cancelOpen && cancelExpectation && (
        <CancelRideDialog
          key={`${cancelExpectation.status}/${cancelExpectation.driver_id}/${cancelExpectation.driver_redispatch_at}`}
          rideId={ride.id}
          userId={userId}
          expected={cancelExpectation}
          current={rideNow}
          cancelable={CANCELABLE_STATUSES.includes(ride.status)}
          guestRide={guest.isGuest}
          onVersionChanged={() => { void fetchRide(); }}
          onReview={() => setCancelExpectation(rideNow)}
          onClose={() => setCancelOpen(false)}
          onCanceled={() => { setCancelOpen(false); fetchRide(); }}
        />
      )}

      {pendingStop && (
        <AddStopDialog
          address={pendingStop.address}
          extra={pendingStop.estimateFailed ? null : {
            distanceKm: pendingStop.extraDistanceKm,
            durationMin: pendingStop.extraDurationMin,
            fare: ride.payment_method === 'tricicoin' ? formatTRC(pendingStop.extraFareCup) : formatCUP(pendingStop.extraFareCup),
          }}
          busy={addingStop}
          failure={addStopFailure}
          onConfirm={() => { void confirmAddStop(); }}
          onClose={() => setPendingStop(null)}
        />
      )}

      {showStopMap && (
        <StopPickerMap
          // Where the ride is now: the stop goes ahead of it.
          center={driverLocation ? { latitude: driverLocation.lat, longitude: driverLocation.lng } : { latitude: pickupLat, longitude: pickupLng }}
          number={waypoints.length + 1}
          onConfirm={handleSelectStop}
          onClose={() => setShowStopMap(false)}
        />
      )}
    </main>
  );
}
