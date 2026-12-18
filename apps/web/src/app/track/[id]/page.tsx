'use client';

import { useRideGuestLabel } from '@tricigo/api';
import { useRidePageSession } from '@/hooks/useRidePageSession';
import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useTranslation } from '@tricigo/i18n/web';
import { AppError, getSupabaseClient, rideService, deliveryService, nearbyService, trustedContactService, incidentService, notificationService, rideReceiptErrorReason } from '@tricigo/api';
import type { RideReceiptErrorReason } from '@tricigo/api';
import { cancellationReasonText, formatCUP, formatTRC, generateReceiptHTML, haversineDistance, isFinishAwaitingRider, riderChargedTotal, shouldOfferMotoFallback, rideCharge, usablePosition, canInviteToSplit, riderExpectedFareCup, riderExpectedFareTrc, settledSplitFare, requesterOwnPayment, rideDriverMarkerType, formatPhoneForDisplay } from '@tricigo/utils';
import { useRideSplitRows } from '@tricigo/api/hooks/useRideSplitRows';
import { SplitChargeRows } from '@/components/SplitChargeRows';
import { finishCashFallbackApplies, riderExpectedFareText } from '@tricigo/utils';
import type { RideWithDriver, RideStatus, Waypoint } from '@tricigo/types';
import type { RideCancelExpectation, RideWithRedispatch } from '@tricigo/api/services/ride';
import { useDriverPosition } from '../../../hooks/useDriverPosition';
import { useRiderLocationSharing } from '../../../hooks/useRiderLocationSharing';
import { useSearchingRide } from '../../../hooks/useSearchingRide';
import { useSearchingDrivers } from '../../../hooks/useSearchingDrivers';
import { useUnreadChatCount } from '../../../hooks/useUnreadChatCount';
import { useTripProgress } from '../../../hooks/useTripProgress';
import { fetchRoute } from '../../../services/geoService';
import { TipFlow } from '../../../components/TipFlow';
import { RateDriverCard } from '../../../components/RateDriverCard';
import { useReadAgain } from '../../../hooks/useReadAgain';
import { trackRideCanceled } from '../../../lib/rideEvents';
import { AddressAutocomplete } from '../../../components/AddressAutocomplete';
import { TrackPanel } from '../TrackPanel';
import { CancelRideDialog } from './CancelRideDialog';
import { FareSplitCard } from './FareSplitCard';
import { RidePaymentLine } from './RidePaymentLine';
import { SupportHelpCard } from './SupportHelpCard';
import { FareRaiseCard } from './FareRaiseCard';
import { StopPickerMap } from './StopPickerMap';
import { DeliveryShareButton } from './DeliveryShareButton';
import { TripShareStatus } from './TripShareStatus';
import { useTripShare } from '../../../hooks/useTripShare';
import { createShareReadGuard, keepShareToken, shareOrCopy, withoutShareToken } from '../../../lib/rideShare';
import { buildShareUrl } from '@tricigo/utils/shareRide';
import { redirectToLogin } from '@/lib/loginReturn';
import { useShownAddress } from '@/lib/useShownAddress';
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

function MapLoadingFallback() {
  const { t } = useTranslation('web');
  return (
    <div style={{ width: '100%', height: '300px', background: 'var(--bg-light)', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <span style={{ color: 'var(--text-tertiary)', fontSize: '0.875rem' }}>{t('web.loading_map', { defaultValue: 'Cargando mapa...' })}</span>
    </div>
  );
}

const TrackingMap = dynamic(() => import('../TrackingMap'), {
  ssr: false,
  loading: () => <MapLoadingFallback />,
});

/* ── SVG Icons ── */
const IconCheck = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
);
const IconX = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></svg>
);
const IconAlert = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
);
const IconShare = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
);
const IconChat = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
);
const IconWhatsApp = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" /></svg>
);
const IconStar = ({ filled }: { filled: boolean }) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill={filled ? '#F59E0B' : 'none'} stroke={filled ? '#F59E0B' : '#d1d5db'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>
);
const IconClock = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>
);
const IconArrowLeft = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" /></svg>
);
const IconPackage = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="16.5" y1="9.4" x2="7.5" y2="4.21" /><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg>
);
const IconNavigate = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polygon points="16 8 10 14 8 16 14 10" /><polygon points="16 8 14 14 10 16 12 10" fill="currentColor" /></svg>
);
const IconPlus = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
);
const IconReceipt = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" /><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8" /><path d="M12 17.5v-11" /></svg>
);
const IconMail = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="16" x="2" y="4" rx="2" /><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" /></svg>
);

/* ── Status Steps Hook ── */
function useStatusSteps() {
  const { t } = useTranslation('web');
  return useMemo(() => [
    { key: 'searching' as RideStatus, label: t('track.step_searching', { defaultValue: 'Buscando conductor' }), stepNumber: 1 },
    { key: 'accepted' as RideStatus, label: t('track.step_accepted', { defaultValue: 'Conductor asignado' }), stepNumber: 2 },
    { key: 'driver_en_route' as RideStatus, label: t('track.step_en_route', { defaultValue: 'En camino a recogerte' }), stepNumber: 3 },
    { key: 'arrived_at_pickup' as RideStatus, label: t('track.step_arrived', { defaultValue: 'Llegó al punto' }), stepNumber: 4 },
    { key: 'in_progress' as RideStatus, label: t('track.step_in_progress', { defaultValue: 'Viaje en curso' }), stepNumber: 5 },
    { key: 'arrived_at_destination' as RideStatus, label: t('track.step_arrived_destination', { defaultValue: 'Llegando a destino' }), stepNumber: 6 },
    { key: 'completed' as RideStatus, label: t('track.step_completed', { defaultValue: 'Viaje completado' }), stepNumber: 7 },
  ], [t]);
}

/* ── Rating Stars ── */
function RatingStars({ rating }: { rating: number }) {
  return (
    <span className="track-driver-rating">
      {[1, 2, 3, 4, 5].map((i) => (
        <IconStar key={i} filled={i <= Math.round(rating)} />
      ))}
      <span style={{ marginLeft: 4 }}>{rating.toFixed(1)}</span>
    </span>
  );
}

/* ── Vertical Status Stepper ── */
function StatusStepper({ steps, currentIdx }: { steps: { key: string; label: string; stepNumber: number }[]; currentIdx: number }) {
  return (
    <div className="track-stepper">
      {steps.map((step, idx) => {
        const isDone = idx < currentIdx;
        const isActive = idx === currentIdx;
        return (
          <div key={step.key} className="track-stepper-step">
            <div className="track-stepper-indicator">
              <div className={`track-stepper-dot ${isDone ? 'track-stepper-dot--done' : isActive ? 'track-stepper-dot--active' : 'track-stepper-dot--pending'}`}>
                {isDone ? <IconCheck /> : step.stepNumber}
              </div>
              {idx < steps.length - 1 && (
                <div className={`track-stepper-line ${isDone ? 'track-stepper-line--done' : 'track-stepper-line--pending'}`} />
              )}
            </div>
            <span className={`track-stepper-label ${isActive ? 'track-stepper-label--active' : isDone ? 'track-stepper-label--done' : ''}`}>
              {step.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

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
  const { t } = useTranslation('web');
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  // What to tell the rider when sharing could not finish by itself.
  const [shareProblem, setShareProblem] = useState<{ url: string | null } | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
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
  const [deliveryDetails, setDeliveryDetails] = useState<{
    recipient_name?: string; recipient_phone?: string; package_description?: string;
    package_category?: string; estimated_weight_kg?: number; client_accompanies?: boolean;
    pickup_photo_url?: string | null; delivery_photo_url?: string | null;
    delivery_otp?: string | null;
  } | null>(null);
  const statusSteps = useStatusSteps();

  // Driver position via polling RPC (BUG-277 — the broadcast channel is dead;
  // the GPS loop only writes via update_driver_position). Active only while a
  // driver is assigned and the ride is in flight.
  const driverActive = !!ride && ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress'].includes(ride.status);
  const driverPos = useDriverPosition(ride?.driver_id, driverActive);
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
    () => (driverActive && driverLat != null && driverLng != null ? { lat: driverLat, lng: driverLng } : null),
    [driverActive, driverLat, driverLng],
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

  // Dynamic ETA (min) recomputed from the driver's live position toward the
  // current target (pickup before in_progress, dropoff during the trip).
  const [dynamicEta, setDynamicEta] = useState<{ min: number; toDropoff: boolean } | null>(null);
  // A time measured to the pickup says nothing about the destination.
  const dynamicEtaMin = dynamicEta && dynamicEta.toDropoff === (ride?.status === 'in_progress') ? dynamicEta.min : null;

  // Trip progress bar (parity con useTripProgress móvil): the pickup→dropoff
  // polyline + total distance, captured once the trip starts so the driver
  // can be projected onto it for a monotonic progress %.
  const [tripRoute, setTripRoute] = useState<{ coordinates: { latitude: number; longitude: number }[]; distanceM: number } | null>(null);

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
    | { address: string; latitude: number; longitude: number; extraDistanceKm: number; extraFareCup: number; extraDurationMin: number; estimateFailed?: boolean }
    | null
  >(null);
  const [maxStopsReached, setMaxStopsReached] = useState(false);
  const [gpsCheckSaidNo, setGpsCheckSaidNo] = useState(false);
  const [finishBusy, setFinishBusy] = useState(false);
  const finishSubmittingRef = useRef(false);
  const [dismissedFinishRequests, setDismissedFinishRequests] = useState<ReadonlySet<string>>(() => new Set());

  // Completion extras state (parity con RideCompleteView).
  const [downloadingReceipt, setDownloadingReceipt] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [receiptEmailed, setReceiptEmailed] = useState(false);
  const [receiptEmailError, setReceiptEmailError] = useState<RideReceiptErrorReason | null>(null);
  const [showRatingReminder, setShowRatingReminder] = useState(false);

  const rideStatusRef = useRef(ride?.status);
  rideStatusRef.current = ride?.status;
  // Consecutive "not found" polls (RLS reject / inexistent ride). After a few
  // we stop the 3s poll so we don't hammer the DB forever for a ride the user
  // can never see; a transient null still tolerates a couple of retries.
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
          return read.startedBeforeRevoke() ? keepShareToken(held, data) : data;
        });
        setError(null);
      } else if (!rideStatusRef.current) {
        notFoundStreakRef.current += 1;
        setError(t('track.not_found', { defaultValue: 'Viaje no encontrado.' }));
      }
    } catch {
      if (!rideStatusRef.current) {
        setError(t('track.error_loading', { defaultValue: 'Error al cargar el viaje.' }));
      }
    } finally {
      setLoading(false);
    }
  }, [rideId, t, userId, shareReads]);

  // The polling stops when the ride ends. If the read that closed it did not
  // bring who drove, the rating is missing: read it again when the connection
  // or the tab comes back.
  useReadAgain(fetchRide, ride?.status === 'completed' && !!ride.driver_id && !ride.driver_user_id);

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
    if (sharing) return;
    setSharing(true);
    setShareProblem(null);
    try {
      // Not ride.share_token: a poll that started before "Dejar de compartir" may still carry the revoked link.
      let token = tripShare.shareToken;
      if (!token) {
        try {
          token = await rideService.generateShareToken(rideId);
        } catch {
          setShareProblem({ url: null });
          return;
        }
        fetchRide();
      }
      const url = buildShareUrl(token);
      const result = await shareOrCopy({ title: 'TriciGo', text: t('common:web.share_trip_message', { url }), copyText: url });
      if (result === 'shared' || result === 'copied') tripShare.markShared();
      if (result === 'copied') {
        setShareCopied(true);
        setTimeout(() => setShareCopied(false), 2000);
      }
      if (result === 'failed') {
        // The rider copies the link by hand, so it counts as shared: without the
        // mark there was no "Dejar de compartir".
        tripShare.markShared();
        setShareProblem({ url });
      }
    } finally {
      setSharing(false);
    }
  };

  const handleFinishResponse = async (confirm: boolean) => {
    if (!ride || ride.id !== rideId || !isFinishAwaitingRider(ride) || finishSubmittingRef.current) return;
    const requestKey = `${ride.id}:${ride.finish_requested_at}`;
    if (dismissedFinishRequests.has(requestKey)) return;
    finishSubmittingRef.current = true;
    setFinishBusy(true);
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
        alert(t('track.finish_error', { defaultValue: 'No se pudo enviar tu respuesta. Prueba de nuevo.' }));
      }
    } finally {
      finishSubmittingRef.current = false;
      setFinishBusy(false);
    }
  };

  const refetchWaypoints = useCallback(() => {
    rideService.getRideWaypoints(rideId).then(setWaypoints).catch(() => {});
  }, [rideId]);

  // Add-stop flow (parity con RideActiveView): pick address → estimate the
  // fare delta → confirm → addWaypointToActiveRide → refetch the list.
  // Extra time matches the server trigger (00341): urban 25 km/h.
  const extraMinFromKm = (km: number) => Math.max(0, Math.round((km / 25) * 60));

  const handleSelectStop = async (result: { address: string; latitude: number; longitude: number }) => {
    setMaxStopsReached(false);
    setEstimatingStop(true);
    try {
      const existing = waypoints.map((w) => ({ latitude: w.location.latitude, longitude: w.location.longitude }));
      const { extraDistanceKm, extraFareCup } = await rideService.estimateWaypointAddition(
        rideId, result.latitude, result.longitude, existing,
      );
      setPendingStop({ address: result.address, latitude: result.latitude, longitude: result.longitude, extraDistanceKm, extraFareCup, extraDurationMin: extraMinFromKm(extraDistanceKm) });
    } catch {
      // Fall back to adding without preview rather than blocking the feature —
      // but flag it so the modal says "estimate unavailable" instead of
      // rendering misleading "+$0 / +0.0 km" as if it were real data (the
      // server still charges the actual detour).
      setPendingStop({ address: result.address, latitude: result.latitude, longitude: result.longitude, extraDistanceKm: 0, extraFareCup: 0, extraDurationMin: 0, estimateFailed: true });
    } finally {
      setEstimatingStop(false);
      setAddStopOpen(false);
      setShowStopMap(false);
    }
  };

  const confirmAddStop = async () => {
    if (!pendingStop) return;
    setAddingStop(true);
    try {
      await rideService.addWaypointToActiveRide(rideId, pendingStop.address, pendingStop.latitude, pendingStop.longitude);
      setPendingStop(null);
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
      } else {
        // Any other failure (network, server rejection) was silently
        // swallowed — the modal just stopped spinning with no feedback.
        alert(t('track.add_stop_failed', { defaultValue: 'No se pudo agregar la parada. Intenta de nuevo.' }));
      }
    } finally {
      setAddingStop(false);
    }
  };

  // Receipt download — fetch the receipt data, render the shared HTML5
  // template and open it in a new tab to print/save as PDF (parity con
  // handleDownloadReceipt en RideCompleteView, que usa Print + Share).
  const handleDownloadReceipt = async () => {
    if (downloadingReceipt) return;
    setDownloadingReceipt(true);
    // Open the tab synchronously inside the click gesture so popup blockers
    // don't kill it after the await.
    const win = typeof window !== 'undefined' ? window.open('', '_blank') : null;
    try {
      const data = await rideService.getReceiptData(rideId, 'passenger');
      const html = generateReceiptHTML({ ...data, pickupAddress: shownAddress(data.pickupAddress), dropoffAddress: shownAddress(data.dropoffAddress) });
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
      alert(t('track.receipt_error', { defaultValue: 'No se pudo generar el recibo. Prueba de nuevo en un momento.' }));
    } finally {
      setDownloadingReceipt(false);
    }
  };

  const handleEmailReceipt = async () => {
    if (!userId || sendingEmail) return;
    setSendingEmail(true);
    setReceiptEmailError(null);
    try {
      await notificationService.sendRideReceipt(rideId);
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
    const interval = setInterval(() => {
      // Stop on a terminal ride, or after 3 straight "not found" polls (the ride
      // is unreadable/inexistent — RLS won't change, so don't keep hammering).
      if (TERMINAL.includes(rideStatusRef.current ?? '') || notFoundStreakRef.current >= 3) {
        clearInterval(interval);
        return;
      }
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
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rideId, fetchRide]);

  // If the ride goes terminal (e.g. the driver cancels) while the rider has the
  // add-stop sheet / full-screen map / confirm modal open, close it all so a
  // stale "¿Agregar parada?" can't sit over a canceled ride (or fire an
  // addWaypoint on a dead ride).
  useEffect(() => {
    if (ride && ['completed', 'canceled', 'failed', 'no_driver_found', 'disputed'].includes(ride.status)) {
      setAddStopOpen(false);
      setShowStopMap(false);
      setPendingStop(null);
    }
    // Nothing left to cancel: the driver picked the rider up, or the ride ended.
    if (ride && !CANCELABLE_STATUSES.includes(ride.status)) setCancelOpen(false);
  }, [ride?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Polling cannot silently rebind an open confirmation to another assignment/search generation.
  useEffect(() => {
    if (cancelOpen && cancelExpectation && ride
      && (ride.status !== cancelExpectation.status || ride.driver_id !== cancelExpectation.driver_id
        || (ride.driver_redispatch_at ?? null) !== cancelExpectation.driver_redispatch_at)) setCancelOpen(false);
  }, [cancelOpen, cancelExpectation, ride]);

  useEffect(() => {
    setDynamicEta(null);
    etaReqIdRef.current += 1;
    etaThrottleRef.current = 0;
    etaTargetRef.current = null;
    setTripRoute(null);
    setDriverStuck(false);
    lastMovePosRef.current = null;
    lastMoveAtRef.current = Date.now();
    setGpsCheckSaidNo(false);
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

  // The ride's rider: the payment line is theirs alone (TG-109).
  const isRideRider = !!userId && !!ride && userId === ride.customer_id;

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
  const etaTargetRef = useRef<boolean | null>(null);
  // Latest-request-wins guard instead of a cleanup `cancelled` flag: the old
  // cleanup aborted the in-flight route fetch on EVERY re-render (deps included
  // the per-poll `ride` object identity), so the ETA promise was discarded
  // before resolving and the badge almost never appeared — while each aborted
  // attempt still consumed the 30s throttle window.
  const etaReqIdRef = useRef(0);
  const rideStatus = ride?.status;
  const pickupLatDep = typeof ride?.pickup_location === 'object' ? ride.pickup_location.latitude : 0;
  const pickupLngDep = typeof ride?.pickup_location === 'object' ? ride.pickup_location.longitude : 0;
  const dropoffLatDep = typeof ride?.dropoff_location === 'object' ? ride.dropoff_location.latitude : 0;
  const dropoffLngDep = typeof ride?.dropoff_location === 'object' ? ride.dropoff_location.longitude : 0;
  useEffect(() => {
    if (!rideStatus || !driverLocation || !driverActive) { etaReqIdRef.current += 1; setDynamicEta(null); return; }
    const now = Date.now();
    const inProgress = rideStatus === 'in_progress';
    // A new target (the trip started) does not wait for the last one's turn.
    if (etaTargetRef.current === inProgress && now - etaThrottleRef.current < 30_000) return;
    etaTargetRef.current = inProgress;
    etaThrottleRef.current = now;
    const target = inProgress ? { lat: dropoffLatDep, lng: dropoffLngDep } : { lat: pickupLatDep, lng: pickupLngDep };
    if (!target.lat || !target.lng) return;
    const reqId = ++etaReqIdRef.current;
    fetchRoute({ lat: driverLocation.lat, lng: driverLocation.lng }, target)
      .then((r) => { if (etaReqIdRef.current === reqId && r) setDynamicEta({ min: Math.max(1, Math.ceil(r.duration_s / 60)), toDropoff: inProgress }); })
      .catch(() => { /* keep last ETA */ });
  }, [rideStatus, driverLocation, driverActive, pickupLatDep, pickupLngDep, dropoffLatDep, dropoffLngDep]);

  // Capture the pickup→dropoff polyline once the trip starts so the progress
  // bar can project the driver onto a fixed path (monotonic %). Fetched a
  // single time per ride.
  useEffect(() => {
    if (!ride || ride.status !== 'in_progress' || tripRoute) return;
    const pLat = typeof ride.pickup_location === 'object' ? ride.pickup_location.latitude : 0;
    const pLng = typeof ride.pickup_location === 'object' ? ride.pickup_location.longitude : 0;
    const dLat = typeof ride.dropoff_location === 'object' ? ride.dropoff_location.latitude : 0;
    const dLng = typeof ride.dropoff_location === 'object' ? ride.dropoff_location.longitude : 0;
    if (!pLat || !pLng || !dLat || !dLng) return;
    let cancelled = false;
    fetchRoute({ lat: pLat, lng: pLng }, { lat: dLat, lng: dLng })
      .then((r) => {
        if (cancelled || !r) return;
        setTripRoute({
          coordinates: r.coordinates.map(([lat, lng]) => ({ latitude: lat, longitude: lng })),
          distanceM: r.distance_m,
        });
      })
      .catch(() => { /* progress bar falls back to inactive */ });
    return () => { cancelled = true; };
  }, [ride, tripRoute]);

  const tripProgress = useTripProgress({
    driverLocation: driverPos.position
      ? { latitude: driverPos.position.latitude, longitude: driverPos.position.longitude }
      : null,
    routeCoordinates: tripRoute?.coordinates ?? null,
    totalDistanceM: tripRoute?.distanceM ?? null,
    etaMinutes: dynamicEtaMin ?? (ride && ride.estimated_duration_s > 0 ? Math.ceil(ride.estimated_duration_s / 60) : null),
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
    if (!active) { setWaypoints([]); return; }
    refetchWaypoints();
  }, [ride?.id, ride?.status, refetchWaypoints]);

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

  /* ── Loading State ── */
  // Auth gate — block render until authenticated (BUG-004 fix)
  if (authLoading || !userId) {
    return (
      <div className="track-page" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center', color: 'var(--text-tertiary)' }}>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '0.5rem' }}>
            Trici<span style={{ color: 'var(--primary-text)' }}>Go</span>
          </div>
          <p style={{ fontSize: '0.875rem' }}>{t('common:loading', { defaultValue: 'Cargando...' })}</p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="track-page" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ padding: '2rem', textAlign: 'center' }}>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '0.5rem' }}>
            Trici<span style={{ color: '#00C853' }}>Go</span>
          </div>
          <p style={{ color: 'var(--text-tertiary)', fontSize: '0.875rem' }}>{t('track.loading_trip_data', { defaultValue: 'Cargando datos del viaje...' })}</p>
        </div>
      </div>
    );
  }

  /* ── Error State ── */
  if (error || !ride) {
    return (
      <div className="track-page" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
        <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'rgba(239,68,68,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <IconX />
        </div>
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-base)' }}>{error ?? t('track.not_found', { defaultValue: 'Viaje no encontrado.' })}</p>
        <Link href="/" className="track-back-link"><IconArrowLeft /> {t('rides.back_home', { defaultValue: 'Volver al inicio' })}</Link>
      </div>
    );
  }

  const currentStepIdx = statusSteps.findIndex((s) => s.key === ride.status);
  const isCanceled = ride.status === 'canceled';
  // TG-98: a code the server or an app stored becomes a sentence; never print it raw.
  const cancelReason = isCanceled ? cancellationReasonText(ride.cancellation_reason, t, ride) : null;
  const isDisputed = ride.status === 'disputed';
  const isTerminal = isCanceled || isDisputed || ride.status === 'completed';
  // TG-123: "final" only for a ride that was charged.
  const charge = rideCharge(ride);
  const splitFare = settledSplitFare(ride, splitRows ?? []);
  // TG-109: the payment line is the rider's. While the ride is on, a split ride waits for the
  // splits (one list, useRideSplitRows), or it would show the whole fare as the rider's part.
  // Once closed it says how the requester paid only when that is known: with invitees, their own
  // part only, never an invitee's cash (TG-111), so it replaces the mixed-payment row.
  const showPaymentLine = isRideRider && (!ride.is_split || splitRows !== undefined);
  const showClosedPaymentLine = isRideRider && requesterOwnPayment(ride, splitRows ?? null) != null;

  const pickupLat = typeof ride.pickup_location === 'object' ? ride.pickup_location.latitude : 0;
  const pickupLng = typeof ride.pickup_location === 'object' ? ride.pickup_location.longitude : 0;
  const dropoffLat = typeof ride.dropoff_location === 'object' ? ride.dropoff_location.latitude : 0;
  const dropoffLng = typeof ride.dropoff_location === 'object' ? ride.dropoff_location.longitude : 0;

  // Proximity feedback (parity con ProximityBanner del client): cuando el
  // conductor entra en ~300m del punto activo, avisamos al pasajero.
  const PROXIMITY_THRESHOLD_M = 300;
  const showArrivingPickup = !!driverLocation
    && ['accepted', 'driver_en_route'].includes(ride.status)
    && haversineDistance({ latitude: driverLocation.lat, longitude: driverLocation.lng }, { latitude: pickupLat, longitude: pickupLng }) < PROXIMITY_THRESHOLD_M;
  const showApproachingDropoff = !!driverLocation
    && ride.status === 'in_progress'
    && haversineDistance({ latitude: driverLocation.lat, longitude: driverLocation.lng }, { latitude: dropoffLat, longitude: dropoffLng }) < PROXIMITY_THRESHOLD_M;

  const statusBadgeClass = ride.status === 'completed' ? 'track-status-badge--completed'
    : ride.status === 'searching' ? 'track-status-badge--searching'
    : 'track-status-badge--active';

  const statusLabel = ride.status === 'completed' ? t('track.step_completed', { defaultValue: 'Viaje completado' })
    : ride.status === 'searching' ? t('track.step_searching', { defaultValue: 'Buscando conductor' })
    : t('track.step_in_progress', { defaultValue: 'Viaje en curso' });

  return (
    <div className="track-page">
      <div className="track-layout">
        {/* ═══ LEFT: Map Hero ═══ */}
        <div className="track-map-hero">
          <TrackingMap
            pickupLat={pickupLat}
            pickupLng={pickupLng}
            dropoffLat={dropoffLat}
            dropoffLng={dropoffLng}
            driverLat={driverLocation?.lat}
            driverLng={driverLocation?.lng}
            vehicleType={rideDriverMarkerType(ride.service_type, ride.vehicle_type)}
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

          {/* Minutes measured from the driver's position, and to where (D06). Without
              a position there is none: the badge used to show the length of the
              trip while nobody had accepted it yet. */}
          {dynamicEtaMin != null && ['accepted', 'driver_en_route', 'in_progress'].includes(ride.status) && (
            <div className="track-eta-badge">
              <IconClock />
              <span>
                {ride.status === 'in_progress'
                  ? t('track.eta_dropoff', { min: dynamicEtaMin })
                  : t('track.eta_pickup', { min: dynamicEtaMin })}
              </span>
            </div>
          )}

          {/* Nearby drivers count during searching */}
          {ride.status === 'searching' && (
            <div style={{ position: 'absolute', bottom: 'var(--track-map-overlay-bottom, 16px)', left: 16, background: 'rgba(0,0,0,0.7)', color: '#fff', padding: '6px 12px', borderRadius: 20, fontSize: '0.8125rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: (searchingDrivers.length > 0 || nearbyVehicles.length > 0) ? '#00C853' : 'var(--primary, #FF4D00)',
                display: 'inline-block',
                animation: (searchingDrivers.length === 0 && nearbyVehicles.length === 0) ? 'searchPulse 1.5s ease-in-out infinite' : 'none',
              }} />
              {searchingDrivers.length > 0
                ? t('track.drivers_reviewing', { count: searchingDrivers.length })
                : searchRound > 0
                  ? t('track.search_expanding', { defaultValue: 'Ampliando la búsqueda…' })
                  : nearbyVehicles.length > 0
                    ? t('track.drivers_nearby', { defaultValue: '{{count}} conductores cerca', count: nearbyVehicles.length })
                    : t('rider:searching.no_drivers_yet', { defaultValue: 'Buscando conductores cercanos...' })}
            </div>
          )}

          {/* Trip progress bar — floating at the bottom of the map, only
              during the trip (parity con TripProgressBar móvil; useTripProgress
              proyecta el GPS del conductor sobre la polyline → % monótono). */}
          {tripProgress.isActive && (
            <div style={{ position: 'absolute', bottom: 'var(--track-map-overlay-bottom, 16px)', left: 16, right: 16, background: 'var(--bg-card)', borderRadius: 12, padding: '0.7rem 0.9rem', boxShadow: '0 4px 16px rgba(0,0,0,0.18)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  {tripProgress.progressPercent >= 100
                    ? t('track.progress_arrived', { defaultValue: 'Llegando al destino' })
                    : t('track.progress_en_route', { defaultValue: 'En camino al destino' })}
                </span>
                <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                  {tripProgress.distanceRemainingKm} km
                  {tripProgress.etaMinutes != null && tripProgress.etaMinutes > 0 ? ` · ~${tripProgress.etaMinutes} min` : ''}
                </span>
              </div>
              <div style={{ height: 6, borderRadius: 999, background: 'var(--switch-off)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${tripProgress.progressPercent}%`, background: 'var(--primary, #FF4D00)', borderRadius: 999, transition: 'width 0.5s ease' }} />
              </div>
            </div>
          )}
        </div>

        {/* ═══ RIGHT: Info Panel ═══ */}
        <TrackPanel>
          {/* Header */}
          <div>
            <Link href="/" className="track-back-link"><IconArrowLeft /> {t('rides.back_home', { defaultValue: 'Volver al inicio' })}</Link>
          </div>

          <div className="track-panel-header">
            <div>
              <h1 className="track-panel-title">
                {ride.ride_mode === 'cargo'
                  ? t('track.title_delivery', { defaultValue: 'Seguimiento de envío' })
                  : t('track.title', { defaultValue: 'Seguimiento de viaje' })}
              </h1>
              <span className="track-panel-id">ID: {ride.id.slice(0, 8)}</span>
            </div>
            {/* A canceled or disputed ride says it in the card below, once (I25). */}
            {!isCanceled && !isDisputed && (
              <span className={`track-status-badge ${statusBadgeClass}`} aria-live="polite">{statusLabel}</span>
            )}
          </div>

          {/* Status Stepper or Canceled/Disputed */}
          {isCanceled ? (
            <div className="track-canceled-card track-card">
              <div className="track-canceled-icon"><IconX /></div>
              <div className="track-canceled-title">{t('track.canceled', { defaultValue: 'Viaje cancelado' })}</div>
              {cancelReason && (
                <div className="track-canceled-reason">{cancelReason}</div>
              )}
            </div>
          ) : isDisputed ? (
            <div className="track-disputed-card track-card">
              <div className="track-canceled-icon" style={{ background: 'rgba(245,158,11,0.1)' }}>
                <IconAlert />
              </div>
              <div className="track-canceled-title">{t('track.disputed', { defaultValue: 'Viaje en disputa' })}</div>
            </div>
          ) : (
            <div className="track-card">
              <StatusStepper steps={statusSteps} currentIdx={currentStepIdx} />
            </div>
          )}

          {/* What the rider pays and how, while the ride is on (TG-109). */}
          {showPaymentLine && !isTerminal && <RidePaymentLine ride={ride} splits={splitRows ?? []} />}
          {ride.status === 'searching' && !ride.driver_id && ride.driver_redispatch_at && (
            <div className="track-card" role="status">{t('rider:ride.driver_redispatch_notice')}</div>
          )}

          {/* Moto Deportiva fallback: cancel (free while searching) and go back to
              /book with the same trip and the regular moto preselected. */}
          {ride.status === 'searching' && userId === ride.customer_id && shouldOfferMotoFallback({
            serviceType: ride.service_type,
            status: ride.status,
            elapsedSeconds: Math.max(0, (nowMs - Math.max(
              new Date(ride.created_at).getTime(),
              ride.scheduled_at ? new Date(ride.scheduled_at).getTime() : 0,
            )) / 1000),
          }) && (
            <div className="track-card" style={{ border: '1px solid var(--border)' }}>
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>
                {t('moto_deportiva.fallback_title', { defaultValue: 'La Moto Deportiva no respondió' })}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-tertiary)', margin: '4px 0 10px' }}>
                {t('moto_deportiva.fallback_body', { defaultValue: 'Puedes pedir una Moto normal con el mismo destino.' })}
              </div>
              <button
                className="track-action-btn"
                disabled={switchingToMoto}
                onClick={async () => {
                  setSwitchingToMoto(true);
                  try {
                    const canceled = await rideService.cancelRide(rideId, userId ?? undefined, 'moto_deportiva_fallback', {
                      status: ride.status, driver_id: ride.driver_id, driver_redispatch_at: ride.driver_redispatch_at ?? null,
                    });
                    trackRideCanceled(rideId, 'moto_deportiva_fallback', canceled?.ratingImpact);
                  } catch (err) {
                    if ((err as { code?: string } | null)?.code === 'RIDE_CANCEL_VERSION_CHANGED') {
                      setSwitchingToMoto(false);
                      await fetchRide();
                      return;
                    }
                    // Already closed server-side is fine; any other failure keeps the
                    // rider here (the ride may still be searching) and says so.
                    if ((err as { code?: string } | null)?.code !== 'RIDE_ALREADY_CLOSED') {
                      alert(t('track.cancel_failed', { defaultValue: 'No se pudo cancelar el viaje. Verifica tu conexión e intenta de nuevo.' }));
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
                    }));
                  } catch { /* storage unavailable: book opens empty */ }
                  router.push('/book');
                }}
              >
                {t('moto_deportiva.fallback_cta', { defaultValue: 'Cambiar a Moto' })}
              </button>
            </div>
          )}

          {/* Support-assisted matching (00628): a type change support proposed, and "Pedir ayuda". */}
          {ride.status === 'searching' && userId === ride.customer_id && (
            <SupportHelpCard
              rideId={ride.id}
              pickupAddress={ride.pickup_address ?? null}
              dropoffAddress={ride.dropoff_address ?? null}
              startedAtMs={Math.max(
                new Date(ride.created_at).getTime(),
                ride.scheduled_at ? new Date(ride.scheduled_at).getTime() : 0,
              )}
              sharedRide={!!ride.shared_ride}
              onChanged={fetchRide}
            />
          )}
          {ride.status === 'searching' && userId === ride.customer_id && (
            <FareRaiseCard key={ride.id} ride={ride} onRaised={fetchRide} />
          )}

          {/* Proximity banner — el conductor entró en ~300m del punto activo
              (parity con ProximityBanner del client). */}
          {(showArrivingPickup || showApproachingDropoff) && (
            <div className="track-card" style={{ background: 'rgba(0,200,83,0.1)', border: '1px solid rgba(0,200,83,0.4)', display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: '1.2rem' }} aria-hidden="true">📍</span>
              <span style={{ flex: 1, fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                {showArrivingPickup
                  ? t('track.driver_arriving', { defaultValue: 'Tu conductor está llegando al punto de recogida' })
                  : t('track.approaching_dest', { defaultValue: 'Estás llegando a tu destino' })}
              </span>
            </div>
          )}

          {/* Driver GPS unavailable — rider consent (parity con RideActiveView) */}
          {ride.driver_gps_status === 'unavailable' && (
            <div className="track-card" style={{ background: 'rgba(220,38,38,0.08)', border: '1px solid rgba(220,38,38,0.35)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <span style={{ color: '#dc2626', flexShrink: 0 }}><IconAlert /></span>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-primary)', fontWeight: 600 }}>
                  {t('track.gps_unavailable_title', { defaultValue: 'El GPS de tu conductor no está disponible' })}
                </span>
              </div>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
                {t('track.gps_unavailable_body', { defaultValue: 'No podremos mostrar su ubicación en vivo. ¿Continuar igual o cancelar sin cargo?' })}
              </p>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button type="button" onClick={() => { rideService.riderRespondToGpsUnavailable(rideId, true).then(() => fetchRide()).catch(() => {}); }}
                  style={{ flex: 1, padding: '0.6rem', borderRadius: '0.6rem', border: '1px solid var(--border)', background: 'var(--bg-card)', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                  {t('track.gps_continue', { defaultValue: 'Continuar igual' })}
                </button>
                <button type="button" onClick={() => { rideService.riderRespondToGpsUnavailable(rideId, false).then(() => fetchRide()).catch(() => {}); }}
                  style={{ flex: 1, padding: '0.6rem', borderRadius: '0.6rem', border: 'none', background: '#dc2626', color: '#fff', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 700 }}>
                  {t('track.gps_cancel_free', { defaultValue: 'Cancelar sin cargo' })}
                </button>
              </div>
            </div>
          )}

          {/* Passenger confirmation of the driver's finish request. */}
          {!isTerminal && isFinishAwaitingRider(ride) && !dismissedFinishRequests.has(`${ride.id}:${ride.finish_requested_at}`) && (
            <div className="track-card" style={{ background: 'rgba(255,77,0,0.08)', border: '1px solid var(--primary, #FF4D00)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <span style={{ color: 'var(--primary-text)', flexShrink: 0 }} aria-hidden="true"><IconNavigate /></span>
                <span style={{ fontSize: '0.9rem', color: 'var(--text-primary)', fontWeight: 700 }}>
                  {t('track.finish_title', { defaultValue: '¿Llegaste a tu destino?' })}
                </span>
              </div>
              {/* TG-109: an estimate until the ride closes, in the ride's own unit. */}
              <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: finishCashFallbackApplies(ride) ? '0 0 0.4rem' : '0 0 0.75rem' }}>
                {t('track.finish_body', {
                  driverName: ride.driver_name ?? t('track.finish_driver_fallback', { defaultValue: 'Tu chofer' }),
                  amount: riderExpectedFareText(ride),
                  defaultValue: '{{driverName}} dice que el viaje terminó. Si confirmas, se cobran unos {{amount}}.',
                })}
              </p>
              {finishCashFallbackApplies(ride) && (
                <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', fontWeight: 600, margin: '0 0 0.75rem' }}>
                  {t('track.finish_cash_fallback')}
                </p>
              )}
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button type="button" disabled={finishBusy} onClick={() => { void handleFinishResponse(true); }}
                  style={{ flex: 1, padding: '0.6rem', borderRadius: '0.6rem', border: 'none', background: 'var(--primary, #FF4D00)', color: 'var(--on-primary)', cursor: finishBusy ? 'not-allowed' : 'pointer', fontSize: '0.82rem', fontWeight: 700, opacity: finishBusy ? 0.7 : 1 }}>
                  {t('track.finish_yes', { defaultValue: 'Sí, llegué' })}
                </button>
                <button type="button" disabled={finishBusy} onClick={() => { void handleFinishResponse(false); }}
                  style={{ flex: 1, padding: '0.6rem', borderRadius: '0.6rem', border: '1px solid var(--border)', background: 'var(--bg-card)', cursor: finishBusy ? 'not-allowed' : 'pointer', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', opacity: finishBusy ? 0.7 : 1 }}>
                  {t('track.finish_no', { defaultValue: 'No, todavía no' })}
                </button>
              </div>
            </div>
          )}

          {/* Confirmar llegada del conductor — el conductor dice que llegó pero
              su GPS lo ubica lejos del punto; el pasajero confirma visualmente
              (parity con RideActiveView BUG-244). Complementa el card de GPS no
              disponible: este aplica cuando hay GPS pero está fuera de rango. */}
          {guest.isGuest && <div className="track-card">
            {t('guest_ride.guest_ride')}{guest.name ? ' ' + guest.name : ''}
          </div>}
          {ride.gps_override_requested_at && !ride.gps_override_confirmed_at && ride.driver_gps_status !== 'unavailable' && (
            <div className="track-card" style={{ background: 'rgba(255,77,0,0.08)', border: '1px solid var(--primary, #FF4D00)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <span style={{ color: 'var(--primary-text)', flexShrink: 0 }}><IconNavigate /></span>
                <span style={{ fontSize: '0.9rem', color: 'var(--text-primary)', fontWeight: 700 }}>
                  {t('track.gps_check_title', { defaultValue: '¿Tu conductor está aquí?' })}
                </span>
              </div>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
                {ride.requester_rides_along === false ? t('guest_ride.confirm_arrival') : t('track.gps_check_body', {
                  driverName: ride.driver_name ?? t('track.your_driver', { defaultValue: 'Tu conductor' }),
                  distance: ride.gps_check_distance_m ?? '?',
                })}
              </p>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button type="button" onClick={() => { rideService.riderConfirmDriverArrival(rideId).then(() => fetchRide()).catch(() => {}); }}
                  style={{ flex: 1, padding: '0.6rem', borderRadius: '0.6rem', border: 'none', background: 'var(--primary, #FF4D00)', color: 'var(--on-primary)', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 700 }}>
                  {ride.requester_rides_along === false ? t('guest_ride.arrival_yes') : t('track.gps_check_yes', { defaultValue: 'Sí, lo veo' })}
                </button>
                <button type="button" onClick={() => setGpsCheckSaidNo(true)}
                  style={{ flex: 1, padding: '0.6rem', borderRadius: '0.6rem', border: '1px solid var(--border)', background: 'var(--bg-card)', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                  {ride.requester_rides_along === false ? t('guest_ride.arrival_no') : t('track.gps_check_no', { defaultValue: 'No lo veo' })}
                </button>
              </div>
              {gpsCheckSaidNo && (
                <p style={{ fontSize: '0.78rem', color: 'var(--text-tertiary)', margin: '0.6rem 0 0', textAlign: 'center' }}>
                  {t('track.gps_check_dismissed', { defaultValue: 'Le pedimos que se acerque más.' })}
                </p>
              )}
            </div>
          )}

          {/* Tracking health banner — single banner, priority stuck > stale >
              waiting (parity con la versión colapsada de RideActiveView).
              Muestra "Visto hace X" cuando la señal está vieja o el conductor
              no se mueve. */}
          {driverActive && (driverStuck || driverPos.isStale || !driverPos.position) && (
            <div className="track-card" style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.3)', display: 'flex', alignItems: 'flex-start', gap: 10 }}>
              <span style={{ color: '#f59e0b', flexShrink: 0 }}><IconAlert /></span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                  {driverStuck
                    ? t('track.driver_not_moving', { defaultValue: 'Tu conductor no se ha movido en 5 minutos.' })
                    : !driverPos.position
                      ? t('track.waiting_driver_location', { defaultValue: 'Esperando la ubicación del conductor...' })
                      : t('track.signal_stale', { defaultValue: 'La señal del conductor está intermitente. Mostrando su última ubicación conocida.' })}
                </span>
                {driverPos.position && (driverStuck || driverPos.isStale) && (
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-tertiary)' }}>
                    {t('track.last_seen', { time: formatTimeAgo(driverPos.position.recordedAt, t), defaultValue: 'Visto {{time}}' })}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Dividir tarifa — gestión del solicitante en un viaje tricicoin
              activo (parity con FareSplitSheet). Sólo para el dueño del viaje, y
              cuando ya hay conductor (I25). */}
          {ride.requester_rides_along !== false && !isTerminal && userId && userId === ride.customer_id && (canInvite || !!splitRows?.length) && (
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

          {/* Recordatorio de calificación — aparece 5 min después de completar
              si el viaje sigue sin calificar (parity liviano con el rating
              reminder de useRide.ts, sin la notificación local). */}
          {showRatingReminder && canRate && (
            <div className="track-card" style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.4)', display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: '1.2rem' }} aria-hidden="true">⭐</span>
              <span style={{ flex: 1, fontSize: '0.84rem', color: 'var(--text-primary)', fontWeight: 600 }}>
                {t('track.rating_reminder', { defaultValue: 'No olvides calificar tu viaje' })}
              </span>
              <button
                type="button"
                onClick={() => { ratingCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); setShowRatingReminder(false); }}
                style={{ padding: '0.4rem 0.8rem', borderRadius: '0.5rem', border: 'none', background: '#f59e0b', color: 'var(--on-primary)', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 700 }}
              >
                {t('track.rate_now', { defaultValue: 'Calificar' })}
              </button>
            </div>
          )}

          {/* Rate the driver, once per ride */}
          {ride.status === 'completed' && ride.driver_user_id && userId === ride.customer_id && (
            <div ref={ratingCardRef} className="track-rating">
              <RateDriverCard
                rideId={ride.id}
                reviewerId={userId}
                driverUserId={ride.driver_user_id}
                driverName={ride.driver_name}
                onCanRate={setCanRate}
              />
            </div>
          )}

          {/* Propina post-viaje — parity con RideCompleteView (no en efectivo, sin propina previa) */}
          {ride.status === 'completed' && ride.payment_method !== 'cash' && !ride.tip_amount && userId && (
            <TipFlow rideId={ride.id} userId={userId} fareCup={ride.final_fare_cup ?? ride.estimated_fare_cup ?? 0} onTipSubmitted={fetchRide} />
          )}

          {/* Route Card */}
          <div className="track-card">
            <div className="track-route">
              <div className="track-route-dots">
                <div className="track-route-dot track-route-dot--pickup" />
                <div className="track-route-line" />
                <div className="track-route-dot track-route-dot--dropoff" />
              </div>
              <div className="track-route-addresses">
                <div>
                  <div className="track-route-label">{t('track.from', { defaultValue: 'Desde' })}</div>
                  <div className="track-route-address">{shownAddress(ride.pickup_address)}</div>
                </div>
                <div>
                  <div className="track-route-label">{t('track.to', { defaultValue: 'Hasta' })}</div>
                  <div className="track-route-address">{shownAddress(ride.dropoff_address)}</div>
                </div>
              </div>
            </div>
          </div>

          {/* Paradas intermedias + agregar parada (parity con RideActiveView).
              La lista se muestra si hay paradas; el botón "Agregar parada" solo
              durante in_progress (como el cliente), máx 3. */}
          {(waypoints.length > 0 || ride.status === 'in_progress') && !isTerminal && (
            <div className="track-card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: waypoints.length > 0 ? 10 : 0 }}>
                <span style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  {t('track.stops', { defaultValue: 'Paradas' })}
                </span>
                {waypoints.length > 0 && (
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>{waypoints.length}/3</span>
                )}
              </div>

              {waypoints.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: ride.status === 'in_progress' && waypoints.length < 3 ? 12 : 0 }}>
                  {[...waypoints].sort((a, b) => a.sort_order - b.sort_order).map((wp, idx) => {
                    const done = !!wp.departed_at;
                    const current = !!wp.arrived_at && !wp.departed_at;
                    return (
                      <div key={wp.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ width: 22, height: 22, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem', fontWeight: 700, background: done ? '#00C853' : current ? 'var(--primary, #FF4D00)' : 'var(--bg-light)', color: done ? '#fff' : current ? 'var(--on-primary)' : 'var(--text-tertiary)', border: (done || current) ? 'none' : '1px solid var(--border)' }}>
                          {done ? <IconCheck /> : idx + 1}
                        </span>
                        <span style={{ flex: 1, fontSize: '0.82rem', color: done ? 'var(--text-tertiary)' : 'var(--text-primary)', textDecoration: done ? 'line-through' : 'none' }}>
                          {shownAddress(wp.address)}
                        </span>
                        {current && (
                          <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--primary-text)' }}>{t('track.stop_current', { defaultValue: 'Actual' })}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {ride.status === 'in_progress' && waypoints.length < 3 && (
                !addStopOpen ? (
                  <button
                    type="button"
                    onClick={() => { setAddStopOpen(true); setMaxStopsReached(false); }}
                    style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '0.6rem', borderRadius: '0.6rem', border: '1px dashed var(--border)', background: 'transparent', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 600, color: 'var(--primary-text)' }}
                  >
                    <IconPlus /> {t('track.add_stop', { defaultValue: 'Agregar parada' })}
                  </button>
                ) : (
                  <div>
                    <AddressAutocomplete
                      placeholder={t('track.search_address', { defaultValue: 'Buscar dirección...' })}
                      mapboxToken={mapboxToken}
                      proximity={{ latitude: pickupLat, longitude: pickupLng }}
                      onSelect={handleSelectStop}
                    />
                    {/* Alternativa: marcar la parada en el mapa (parity con el
                        map-picker del add-stop móvil). */}
                    <button
                      type="button"
                      onClick={() => setShowStopMap(true)}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 8, padding: '0.55rem', borderRadius: '0.5rem', border: '1px solid var(--border)', background: 'var(--bg-card)', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}
                    >
                      📍 {t('track.pick_on_map', { defaultValue: 'Marcar en el mapa' })}
                    </button>
                    {estimatingStop && (
                      <p style={{ fontSize: '0.78rem', color: 'var(--text-tertiary)', margin: '0.5rem 0 0', textAlign: 'center' }}>
                        {t('track.estimating_stop', { defaultValue: 'Calculando costo adicional...' })}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => setAddStopOpen(false)}
                      style={{ width: '100%', marginTop: 8, padding: '0.5rem', borderRadius: '0.5rem', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '0.78rem', color: 'var(--text-tertiary)' }}
                    >
                      {t('common.cancel', { defaultValue: 'Cancelar' })}
                    </button>
                  </div>
                )
              )}

              {maxStopsReached && (
                <p style={{ fontSize: '0.78rem', color: '#dc2626', margin: '0.5rem 0 0', textAlign: 'center' }}>
                  {t('track.max_stops', { defaultValue: 'Máximo de paradas alcanzado' })}
                </p>
              )}
            </div>
          )}

          {/* Driver Card — clickable when we have the driver_user_id, mirroring
              the mobile app's tap-on-driver-card → /driver-profile/[userId] flow. */}
          {ride.driver_name && (
            <div className="track-card">
              <div className="track-route-label" style={{ marginBottom: 10 }}>{t('track.your_driver', { defaultValue: 'Tu conductor' })}</div>
              {ride.driver_user_id ? (
                <Link
                  href={`/driver-profile/${ride.driver_user_id}`}
                  className="track-driver"
                  style={{ textDecoration: 'none', color: 'inherit', cursor: 'pointer' }}
                  aria-label={t('track.view_driver_profile', { defaultValue: 'Ver perfil del conductor' })}
                >
                  <div className="track-driver-avatar">
                    {ride.driver_name.charAt(0).toUpperCase()}
                  </div>
                  <div className="track-driver-info">
                    <div className="track-driver-name">{ride.driver_name}</div>
                    {ride.vehicle_make && (
                      <div className="track-driver-vehicle">
                        {ride.vehicle_color} {ride.vehicle_make} {ride.vehicle_model}
                      </div>
                    )}
                    {ride.driver_rating && <RatingStars rating={ride.driver_rating} />}
                    {ride.vehicle_plate && (
                      <div className="track-driver-plate">{ride.vehicle_plate}</div>
                    )}
                  </div>
                  <span aria-hidden="true" style={{ marginLeft: 'auto', color: 'var(--text-tertiary)' }}>›</span>
                </Link>
              ) : (
                <div className="track-driver">
                  <div className="track-driver-avatar">
                    {ride.driver_name.charAt(0).toUpperCase()}
                  </div>
                  <div className="track-driver-info">
                    <div className="track-driver-name">{ride.driver_name}</div>
                    {ride.vehicle_make && (
                      <div className="track-driver-vehicle">
                        {ride.vehicle_color} {ride.vehicle_make} {ride.vehicle_model}
                      </div>
                    )}
                    {ride.driver_rating && <RatingStars rating={ride.driver_rating} />}
                    {ride.vehicle_plate && (
                      <div className="track-driver-plate">{ride.vehicle_plate}</div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Delivery Details */}
          {ride.ride_mode === 'cargo' && deliveryDetails && (
            <div className="track-card track-delivery-card">
              <div className="track-delivery-header">
                <IconPackage />
                <span>{t('book.delivery_title', { defaultValue: 'Detalles del envío' })}</span>
                {deliveryDetails.client_accompanies && (
                  <span className="track-delivery-badge">{t('track.delivery_accompanying', { defaultValue: 'Acompañando' })}</span>
                )}
              </div>
              {/* Delivery OTP — visible while the cargo ride is active so the
                  rider can hand the 4-digit code to the recipient (the driver
                  asks for it at drop-off). Parity with mobile ride/[id]. */}
              {!isTerminal && deliveryDetails.delivery_otp && (
                <button
                  type="button"
                  onClick={() => { try { navigator.clipboard?.writeText(deliveryDetails.delivery_otp || ''); } catch { /* clipboard unavailable */ } }}
                  title={t('rider:delivery.tap_to_copy', { defaultValue: 'Toca para copiar' })}
                  style={{
                    width: '100%', margin: '0 0 12px', padding: '12px',
                    background: 'rgba(255,77,0,0.06)', border: '1px solid var(--primary)',
                    borderRadius: 'var(--radius-md)', cursor: 'pointer',
                  }}
                >
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginBottom: 2 }}>
                    {t('track.delivery_code_for_recipient', { defaultValue: 'Código para el destinatario' })}
                  </div>
                  <div style={{ fontSize: '1.7rem', fontWeight: 800, letterSpacing: 8, color: 'var(--primary-text)' }}>
                    {deliveryDetails.delivery_otp}
                  </div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginTop: 2 }}>
                    {t('track.delivery_code_hint', { defaultValue: 'El conductor lo pedirá al entregar · toca para copiar' })}
                  </div>
                </button>
              )}
              {/* The link and the code in one message for the recipient (TG-18, point 3). */}
              {!isTerminal && deliveryDetails.delivery_otp && tripShare.shareToken && (
                <DeliveryShareButton
                  shareToken={tripShare.shareToken}
                  otp={deliveryDetails.delivery_otp}
                  onShared={tripShare.markShared}
                />
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 'var(--text-sm)' }}>
                {deliveryDetails.recipient_name && (
                  <div className="track-delivery-row"><span>{t('track.recipient', { defaultValue: 'Destinatario' })}: </span><strong>{deliveryDetails.recipient_name}</strong></div>
                )}
                {deliveryDetails.recipient_phone && (
                  <div className="track-delivery-row"><span>{t('rider:delivery.recipient_phone', { defaultValue: 'Teléfono' })}: </span>{formatPhoneForDisplay(deliveryDetails.recipient_phone)}</div>
                )}
                {deliveryDetails.package_description && (
                  <div className="track-delivery-row"><span>{t('track.package', { defaultValue: 'Paquete' })}: </span>{deliveryDetails.package_description}</div>
                )}
                <div style={{ display: 'flex', gap: 12, marginTop: 4 }}>
                  {deliveryDetails.package_category && (
                    <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, background: 'rgba(255,77,0,0.1)', color: 'var(--primary-text)', padding: '3px 10px', borderRadius: 'var(--radius-full)' }}>
                      {t(`book.category_${deliveryDetails.package_category}`, { defaultValue: deliveryDetails.package_category.replace(/_/g, ' ') })}
                    </span>
                  )}
                  {deliveryDetails.estimated_weight_kg && (
                    <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-tertiary)' }}>{deliveryDetails.estimated_weight_kg} kg</span>
                  )}
                </div>
              </div>
              {(deliveryDetails.pickup_photo_url || deliveryDetails.delivery_photo_url) && (
                <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
                  {deliveryDetails.pickup_photo_url && (
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginBottom: 4 }}>{t('track.photo_pickup', { defaultValue: 'Foto recogida' })}</div>
                      <img src={deliveryDetails.pickup_photo_url} alt={t('track.photo_pickup', { defaultValue: 'Foto recogida' })} style={{ width: '100%', height: 100, objectFit: 'cover', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }} />
                    </div>
                  )}
                  {deliveryDetails.delivery_photo_url && (
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginBottom: 4 }}>{t('track.photo_delivery', { defaultValue: 'Foto entrega' })}</div>
                      <img src={deliveryDetails.delivery_photo_url} alt={t('track.photo_delivery', { defaultValue: 'Foto entrega' })} style={{ width: '100%', height: 100, objectFit: 'cover', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }} />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Fare Card */}
          <div className="track-card">
            <div className="track-fare">
              <span className="track-fare-label">
                {charge.kind === 'not_charged' ? t('common:ride_charge.not_charged')
                  : charge.kind === 'cancellation_fee' ? t('common:ride_charge.cancellation_fee')
                  : splitFare ? t('rider:ride.split_your_share')
                  : charge.kind === 'charged' && ride.is_split ? t('rider:ride.split_ride_total')
                  : charge.kind === 'charged' ? t('track.final_fare', { defaultValue: 'Tarifa final' })
                  : t('track.estimated_fare', { defaultValue: 'Tarifa estimada' })}
              </span>
              {/* The charged amount includes the tip (parity with rides/[id]). */}
              {charge.kind !== 'not_charged' && (
                <span className="track-fare-amount">{formatCUP(splitFare?.requesterTrc ?? charge.cup)}</span>
              )}
            </div>
            {splitFare && (
              <p style={{ color: 'var(--text-secondary)' }}>
                {t('rider:ride.split_ride_total')} {formatCUP(charge.cup)}
              </p>
            )}
            {charge.kind === 'charged' && splitRows && <SplitChargeRows splits={splitRows} />}
            {/* Descuento aplicado (promo y/o compartir viaje) — parity con
                RideCompleteView ("Descuento aplicado: -$X"). */}
            {!isCanceled && (ride.discount_amount_cup ?? 0) > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                <span style={{ fontSize: '0.82rem', color: '#16a34a', fontWeight: 600 }}>
                  {t('track.discount_applied', { defaultValue: 'Descuento aplicado' })}
                </span>
                <span style={{ fontSize: '0.85rem', color: '#16a34a', fontWeight: 700 }}>
                  -{formatCUP(ride.discount_amount_cup)}
                </span>
              </div>
            )}
            {/* How it was paid, once closed (TG-109): what the server recorded, with the
                mixed split that complete_ride_and_pay computes (the requester's own part). */}
            {showClosedPaymentLine && isTerminal && <RidePaymentLine ride={ride} splits={splitRows ?? []} />}
            {/* Distancia · tiempo del viaje completado (parity con RideCompleteView).
                Mismo clamp defensivo BUG-291: cap a estimado×1.3 (o 100km) para que
                una muestra GPS corrupta nunca muestre "24.000 km". */}
            {ride.status === 'completed' && ride.actual_distance_m != null && (() => {
              const HARD_CEILING_M = 100_000;
              const estM = ride.estimated_distance_m ?? 0;
              const capM = estM > 0 ? Math.min(estM * 1.3, HARD_CEILING_M) : HARD_CEILING_M;
              const km = (Math.min(ride.actual_distance_m, capM) / 1000).toFixed(1);
              const mins = Math.round((ride.actual_duration_s ?? 0) / 60);
              return (
                <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                  <span>{km} km</span>
                  <span>{mins} min</span>
                </div>
              );
            })()}
          </div>

          {/* Recibo — descargar (HTML imprimible → PDF) o enviar por email.
              Solo en viajes completados (parity con RideCompleteView). */}
          {ride.status === 'completed' && (
            <div className="track-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <span style={{ color: 'var(--text-secondary)' }}><IconReceipt /></span>
                <span style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  {t('track.receipt_title', { defaultValue: 'Recibo del viaje' })}
                </span>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={handleDownloadReceipt}
                  disabled={downloadingReceipt}
                  style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '0.65rem', borderRadius: '0.6rem', border: '1px solid var(--border)', background: 'var(--bg-card)', cursor: downloadingReceipt ? 'not-allowed' : 'pointer', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', opacity: downloadingReceipt ? 0.6 : 1 }}
                >
                  <IconReceipt /> {downloadingReceipt ? t('track.receipt_generating', { defaultValue: 'Generando...' }) : t('track.receipt_download', { defaultValue: 'Descargar recibo' })}
                </button>
                <button
                  type="button"
                  onClick={handleEmailReceipt}
                  disabled={sendingEmail || receiptEmailed}
                  style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '0.65rem', borderRadius: '0.6rem', border: '1px solid var(--border)', background: receiptEmailed ? 'rgba(0,200,83,0.1)' : 'var(--bg-card)', cursor: (sendingEmail || receiptEmailed) ? 'default' : 'pointer', fontSize: '0.82rem', fontWeight: 600, color: receiptEmailed ? '#00C853' : 'var(--text-primary)', opacity: sendingEmail ? 0.6 : 1 }}
                >
                  {receiptEmailed
                    ? <><IconCheck /> {t('track.receipt_emailed', { defaultValue: 'Enviado' })}</>
                    : <><IconMail /> {sendingEmail ? t('track.receipt_sending', { defaultValue: 'Enviando...' }) : t('track.receipt_email', { defaultValue: 'Enviar por email' })}</>}
                </button>
              </div>
{receiptEmailError && (
                    <p role="alert" data-testid="receipt-email-error" style={{ margin: '0.5rem 0 0', fontSize: '0.8rem', color: 'var(--error)' }}>
                      {receiptEmailError === 'no_proven_email'
                        ? t('track.receipt_email_no_proven', { defaultValue: 'Confirma tu correo para recibir el recibo.' })
                        : receiptEmailError === 'rate_limited'
                          ? t('track.receipt_email_rate_limited', { defaultValue: 'Ya pediste varios recibos. Espera un rato y vuelve a intentarlo.' })
                          : t('track.receipt_email_failed', { defaultValue: 'No se pudo enviar el recibo' })}
                    </p>
                  )}
            </div>
          )}

          {/* Action Buttons */}
          {!isTerminal && (
            <div className="track-actions">
              {/* Compartir viaje: si aún no hay token, lo generamos al vuelo
                  (parity con handleShareTrip del client, que auto-genera el
                  token cuando falta) y luego copiamos el enlace. */}
              <button
                className="track-action-btn track-action-btn--share"
                disabled={sharing}
                onClick={() => { void handleShareRide(); }}
              >
                {shareCopied ? <><IconCheck /> {t('track.share_link_copied')}</> : <><IconShare /> {sharing ? t('track.share_generating') : t('track.share_ride')}</>}
              </button>
              {/* In-app chat (parity con el botón de chat de RideActiveView):
                  abre /chat/[id] con badge de no-leídos. Antes la web no tenía
                  punto de entrada al chat — sólo el WhatsApp externo. */}
              {driverActive && (
                <Link
                  href={`/chat/${ride.id}`}
                  className="track-action-btn"
                  onClick={() => markChatRead()}
                  style={{ position: 'relative', textDecoration: 'none', border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)' }}
                >
                  <IconChat /> {t('track.chat', { defaultValue: 'Mensajes' })}
                  {unreadChatCount > 0 && (
                    <span style={{ position: 'absolute', top: 4, right: 8, minWidth: 18, height: 18, padding: '0 5px', borderRadius: 9, background: '#dc2626', color: '#fff', fontSize: '0.7rem', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}>
                      {unreadChatCount > 9 ? '9+' : unreadChatCount}
                    </span>
                  )}
                </Link>
              )}
              {ride.driver_phone && (
                <a
                  className="track-action-btn track-action-btn--whatsapp"
                  href={`https://wa.me/${ride.driver_phone.replace(/[^0-9]/g, '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <IconWhatsApp /> {t('track.contact_driver', { defaultValue: 'Contactar' })}
                </a>
              )}
              {/* arrived_at_pickup incluido: el backend acepta cancelar en ese
                  estado y el móvil lo permite (RideActiveView canCancel) —
                  ocultarlo dejaba al pasajero web sin salida. */}
              {CANCELABLE_STATUSES.includes(ride.status) && (
                <button
                  className="track-action-btn track-action-btn--cancel"
                  onClick={() => {
                    setCancelExpectation({ status: ride.status, driver_id: ride.driver_id,
                      driver_redispatch_at: ride.driver_redispatch_at ?? null });
                    setCancelOpen(true);
                  }}
                >
                  {t('rider:ride.cancel_ride')}
                </button>
              )}

              {/* SOS button — visible cuando hay un conductor asignado o
                  el viaje está en marcha. Espejo del SOS de mobile
                  (RideActiveView.tsx:handleSOS). Tres acciones cascada:
                    1. createSOSReport      → registra incidente en DB
                    2. broadcastEmergency   → SMS automático a contactos
                                              de confianza con auto_share
                    3. tel:106              → línea cubana (policía)

                  Confirm dialog para evitar tap accidental. Best-effort
                  en (1) y (2) — si fallan, (3) siempre se ejecuta. */}
              {['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress'].includes(ride.status) && (
                <button
                  type="button"
                  className="track-action-btn track-action-btn--sos"
                  style={{
                    background: '#dc2626',
                    color: 'white',
                    fontWeight: 700,
                    border: 0,
                  }}
                  onClick={async () => {
                    if (!userId) return;
                    if (!confirm(ride.requester_rides_along === false ? t('guest_ride.sos_body') : t('track.sos_confirm', {
                      defaultValue: 'Vas a llamar a emergencias y avisar a tus contactos de confianza por SMS. ¿Confirmas?',
                    }))) return;
                    // Best-effort: run report + broadcast in parallel,
                    // ignore failures, ALWAYS open tel:106 last so the
                    // dialer launches even if the API calls hang.
                    // Coords priority: live driver location (from realtime
                    // channel) → pickup_location → none, never 0,0 (the SMS
                    // then says the position is not known). Trusted contacts
                    // get the most accurate coord we have at the moment of SOS.
                    const pickupPosition = typeof ride.pickup_location === 'object'
                      ? usablePosition(ride.pickup_location?.latitude, ride.pickup_location?.longitude)
                      : null;
                    const at = usablePosition(driverLocation?.lat, driverLocation?.lng) ?? pickupPosition;
                    Promise.allSettled([
                      incidentService.createSOSReport({
                        ride_id: ride.id,
                        reported_by: userId,
                        // against_user_id FK -> users(id); ride.driver_id is the
                        // driver_profiles.id -> use driver_user_id (the FK violation
                        // was failing the whole SOS insert).
                        against_user_id: ride.driver_user_id ?? undefined,
                        description: 'SOS activado por pasajero (web) durante viaje',
                      }),
                      ride.requester_rides_along === false ? Promise.resolve() : trustedContactService.broadcastEmergency({
                        rideId: ride.id,
                        latitude: at?.latitude ?? null,
                        longitude: at?.longitude ?? null,
                        driverName: ride.driver_name ?? null,
                        vehiclePlate: ride.vehicle_plate ?? null,
                        riderName: null,
                      }).then((res) => {
                        // SF-02: a lightweight toast for BOTH outcomes. Showing
                        // nothing on contacts_notified===0 let the rider believe
                        // their emergency contacts were alerted when they weren't.
                        const showSosToast = (text: string, bg: string) => {
                          if (typeof window === 'undefined') return;
                          const toast = document.createElement('div');
                          toast.textContent = text;
                          Object.assign(toast.style, {
                            position: 'fixed', bottom: '5rem', left: '50%', transform: 'translateX(-50%)',
                            background: bg, color: 'white', padding: '0.75rem 1.5rem',
                            borderRadius: '0.75rem', fontSize: '0.875rem', fontWeight: '600',
                            zIndex: '9999', boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                          });
                          document.body.appendChild(toast);
                          setTimeout(() => toast.remove(), 4000);
                        };
                        if (res.contacts_notified > 0) {
                          showSosToast(
                            t('track.sos_contacts_notified', {
                              count: res.contacts_notified,
                            }),
                            '#16a34a',
                          );
                        } else {
                          showSosToast(
                            t('track.sos_contacts_not_reached', {
                              defaultValue: 'No pudimos avisar a tus contactos. Llama al 106.',
                            }),
                            '#dc2626',
                          );
                        }
                      }),
                    ]).catch(() => {
                      // SF-02: do NOT swallow silently on the emergency path —
                      // warn the rider their contacts were not reached.
                      if (typeof window !== 'undefined') {
                        const toast = document.createElement('div');
                        toast.textContent = t('track.sos_contacts_not_reached', {
                          defaultValue: 'No pudimos avisar a tus contactos. Llama al 106.',
                        });
                        Object.assign(toast.style, {
                          position: 'fixed', bottom: '5rem', left: '50%', transform: 'translateX(-50%)',
                          background: '#dc2626', color: 'white', padding: '0.75rem 1.5rem',
                          borderRadius: '0.75rem', fontSize: '0.875rem', fontWeight: '600',
                          zIndex: '9999', boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                        });
                        document.body.appendChild(toast);
                        setTimeout(() => toast.remove(), 4000);
                      }
                    });
                    // Open dialer last (always succeeds — even when
                    // offline the dialer launches, user just sees no
                    // signal indicator). Cuban emergency line is 106.
                    window.location.href = 'tel:106';
                  }}
                  aria-label={t('track.sos_button_aria', { defaultValue: 'SOS — llamar a emergencias y avisar contactos' })}
                >
                  🚨 {t('track.sos_button', { defaultValue: 'SOS' })}
                </button>
              )}
            </div>
          )}
          {!isTerminal && shareProblem && (
            <div role="alert" className="track-card" style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
              {shareProblem.url ? (
                <>
                  {t('track.share_link_manual')}
                  <div style={{ marginTop: 6, userSelect: 'all', overflowWrap: 'anywhere', fontWeight: 600, color: 'var(--text-primary)' }}>{shareProblem.url}</div>
                </>
              ) : t('track.share_link_failed')}
            </div>
          )}
          {!isTerminal && (
            <TripShareStatus shared={tripShare.tripShared} guestRide={guest.isGuest} revoking={tripShare.revoking} onRevoke={tripShare.revoke} />
          )}

          {/* Live Indicator */}
          {!isTerminal && (
            <div className="track-live">
              <span className="track-live-dot" />
              {t('track.live_updates', { defaultValue: 'Actualizando en tiempo real' })}
            </div>
          )}
        </TrackPanel>
      </div>

      {cancelOpen && cancelExpectation && (
        <CancelRideDialog
          rideId={ride.id}
          userId={userId}
          status={cancelExpectation.status}
          expected={cancelExpectation}
          onVersionChanged={() => { setCancelOpen(false); void fetchRide(); }}
          onClose={() => setCancelOpen(false)}
          onCanceled={() => { setCancelOpen(false); fetchRide(); }}
        />
      )}

      {/* Confirmar parada — preview del delta de tarifa antes de agregar
          (parity con el BottomSheet de RideActiveView). */}
      {pendingStop && (
        <div
          onClick={() => { if (!addingStop) setPendingStop(null); }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--bg-card, #fff)', borderRadius: 16, padding: 20, maxWidth: 380, width: '100%', boxShadow: '0 10px 40px rgba(0,0,0,0.25)' }}>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 6px', color: 'var(--text-primary)' }}>
              {t('track.confirm_stop_title', { defaultValue: '¿Agregar esta parada?' })}
            </h3>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0 0 14px', overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
              {shownAddress(pendingStop.address)}
            </p>
            {pendingStop.estimateFailed ? (
              <div style={{ background: 'var(--bg-light)', borderRadius: 12, padding: 14, marginBottom: 14 }}>
                <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                  {t('track.stop_estimate_unavailable', { defaultValue: 'No pudimos calcular ahora cuánto cuesta la parada. Si la agregas, su costo se suma a la tarifa del viaje.' })}
                </p>
              </div>
            ) : (
              <div style={{ background: 'var(--bg-light)', borderRadius: 12, padding: 14, marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('track.extra_distance', { defaultValue: 'Distancia adicional' })}</span>
                  <span style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>+{pendingStop.extraDistanceKm.toFixed(1)} km</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('track.extra_time', { defaultValue: 'Tiempo adicional' })}</span>
                  <span style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>+{pendingStop.extraDurationMin} min</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('track.extra_fare', { defaultValue: 'Tarifa adicional estimada' })}</span>
                  <span style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--primary-text)' }}>+{ride?.payment_method === 'tricicoin' ? formatTRC(pendingStop.extraFareCup) : formatCUP(pendingStop.extraFareCup)}</span>
                </div>
              </div>
            )}
            {/* The note speaks of the amount above: only when there is one (QA R8-09 review). */}
            {!pendingStop.estimateFailed && (
              <p style={{ fontSize: '0.76rem', color: 'var(--text-tertiary)', margin: '0 0 14px', textAlign: 'center' }}>
                {t('track.confirm_stop_note', { defaultValue: 'Este monto se suma a la tarifa del viaje.' })}
              </p>
            )}
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                onClick={() => setPendingStop(null)}
                disabled={addingStop}
                style={{ flex: 1, padding: '0.7rem', borderRadius: '0.6rem', border: '1px solid var(--border)', background: 'var(--bg-card)', cursor: addingStop ? 'not-allowed' : 'pointer', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)' }}
              >
                {t('common.cancel', { defaultValue: 'Cancelar' })}
              </button>
              <button
                type="button"
                onClick={confirmAddStop}
                disabled={addingStop}
                style={{ flex: 1, padding: '0.7rem', borderRadius: '0.6rem', border: 'none', background: 'var(--primary, #FF4D00)', color: 'var(--on-primary)', cursor: addingStop ? 'not-allowed' : 'pointer', fontSize: '0.85rem', fontWeight: 700, opacity: addingStop ? 0.7 : 1 }}
              >
                {addingStop ? t('track.adding_stop', { defaultValue: 'Agregando...' }) : t('track.confirm_add_stop', { defaultValue: 'Confirmar parada' })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Map picker for the add-stop flow (parity con el map-picker móvil). */}
      {showStopMap && (
        <StopPickerMap
          center={{ latitude: pickupLat, longitude: pickupLng }}
          onConfirm={handleSelectStop}
          onClose={() => setShowStopMap(false)}
        />
      )}
    </div>
  );
}
