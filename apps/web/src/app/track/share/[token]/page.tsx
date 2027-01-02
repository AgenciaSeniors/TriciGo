'use client';

// The page of a shared link (/track/share/<token>), without a session. Whoever opens it may be the
// passenger (when somebody else booked the ride, the SMS brings them here), their family or the
// person who receives a package, so nothing here says "tu conductor", "tu envío" or "mi viaje".

import { useEffect, useState, useCallback, useRef } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useTranslation } from '@tricigo/i18n/web';
import { rideService, deliveryService, getSupabaseClient } from '@tricigo/api';
import type { DeliveryBusiness, PublicDeliveryView } from '@tricigo/api';
import type { SharedRideView } from '@tricigo/types';
import { rideDriverMarkerType, serviceMarkerType } from '@tricigo/utils';
import { buildShareUrl } from '@tricigo/utils/shareRide';
import { MapLoading } from '@/components/MapStatus';
import { MapThemeStyle } from '@/components/MapThemeStyle';
import { copyText } from '@/lib/rideShare';
import { useShareAction } from '@/lib/useShareAction';
import { useShownAddress } from '@/lib/useShownAddress';
import { TrackPanel } from '../../TrackPanel';
import { DriverCard } from '../../DriverCard';
import { RideStatusCard } from '../../RideStatusCard';
import { RouteCard } from '../../RouteCard';
import { TrackLoading, TrackUnavailable } from '../../TrackState';
import { LinkIcon, WhatsAppIcon } from '../../icons';
import '../../[id]/track.css';

const TrackingMap = dynamic(() => import('../../TrackingMap'), { ssr: false, loading: () => <MapLoading /> });

/** A ride in one of these is over: its link says so and shows nothing else. */
const ENDED_STATUSES: readonly string[] = ['completed', 'canceled', 'disputed'];

/** How often the page asks whether the link still works, with a ride under way and with only its photo left. */
const POLL_MS = 3_000;
const PHOTO_CHECK_MS = 15_000;
/** And for the stops of the trip. */
const STOPS_READ_MS = 15_000;

/** Reads that fail in a row before the page says that what it shows is old. */
const STALE_AFTER_FAILURES = 2;

/** What the page says of a driver, for a ride that has none or has one it did not read yet. */
const NO_DRIVER = {
  driver_first_name: null, driver_avatar_url: null, driver_rating: null,
  vehicle_make: null, vehicle_model: null, vehicle_color: null,
  vehicle_plate: null, vehicle_photo_url: null, vehicle_type: null,
} satisfies Partial<SharedRideView>;

/** What the poll keeps up to date. The rest of the ride comes only from the full read. */
const liveFields = ({ status, accepted_at, pickup_at, arrived_at_destination_at, completed_at, canceled_at }: LiveFields): LiveFields =>
  ({ status, accepted_at, pickup_at, arrived_at_destination_at, completed_at, canceled_at });
type LiveFields = Pick<SharedRideView, 'status' | 'accepted_at' | 'pickup_at' | 'arrived_at_destination_at' | 'completed_at' | 'canceled_at'>;

const millis = (iso: string | null | undefined): number | null => (iso ? Date.parse(iso) : null);

/**
 * The ride to show after an answer arrives. Answers can arrive out of order (a poll
 * started before the end can answer after it), so once this page showed the ride
 * ended, that is final: an older answer never brings it back. An end that arrives
 * late still wins over a ride under way.
 */
function keepEnded(prev: SharedRideView | null, next: SharedRideView): SharedRideView {
  return prev?.id === next.id && ENDED_STATUSES.includes(prev.status) ? prev : next;
}

/**
 * A read this page used: its number (reads are numbered as they start), and since when the driver
 * it names has the ride, in ms (null: nobody yet).
 */
interface UsedRead { order: number; driverSince: number | null }

/* ── Main Page ── */
export default function SharedTrackingPage() {
  const token = useParams().token as string;
  // Everything below is about one link: another token starts from nothing.
  return <SharedTrip key={token} token={token} />;
}

function SharedTrip({ token }: { token: string }) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const [ride, setRide] = useState<SharedRideView | null>(null);
  const [delivery, setDelivery] = useState<PublicDeliveryView | null>(null);
  // The last read of the package failed: it is asked for again until it answers.
  const [packageFailed, setPackageFailed] = useState(false);
  // The delivery as read AFTER this page knew the ride was completed, the only read that
  // surely has the photo of the delivery. undefined: not read yet; null: not a delivery.
  const [finalDelivery, setFinalDelivery] = useState<PublicDeliveryView | null | undefined>(undefined);
  // The shop that sends it, when the delivery is a shipment of a business (00844).
  const [business, setBusiness] = useState<DeliveryBusiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // The server said that this link leads nowhere: it was revoked, or it expired. A token never
  // works again, so nothing here sets it back, and the ref drops the reads still on their way.
  const [linkDead, setLinkDead] = useState(false);
  const linkDeadRef = useRef(false);
  const [retrying, setRetrying] = useState(false);
  const [failedReads, setFailedReads] = useState(0);
  // Where the driver was, and since when that driver had the ride: the point of the one before says
  // nothing of the one that is coming.
  const [driverSample, setDriverSample] = useState<{ lat: number; lng: number; heading: number | null; driverSince: number | null } | null>(null);
  const { busy: copying, outcome: copyOutcome, share } = useShareAction(token);
  // Set as soon as an answer says the ride ended: answers of polls already on their
  // way are dropped from then on, so neither the ride nor the driver on the map move.
  const endedRef = useRef(false);
  // Reads answer in any order, so an older answer has to be told apart from what the page knows:
  // from any read (newestRef), and from the full read whose name and plate are on screen (shownRef).
  const startedRef = useRef(0);
  const newestRef = useRef<UsedRead>({ order: 0, driverSince: null });
  const shownRef = useRef<UsedRead>({ order: 0, driverSince: null });

  // The map glides from one point to the next. From one driver to another it starts again.
  const drawnRef = useRef<{ driverSince: number | null; map: number }>({ driverSince: null, map: 0 });

  const killLink = useCallback(() => {
    linkDeadRef.current = true;
    setLinkDead(true);
  }, []);

  const fetchRide = useCallback(async () => {
    if (linkDeadRef.current) return;
    const order = ++startedRef.current;
    // Asked at the same time, and optional: it only says whether the ride is a delivery (null for a
    // passenger's), so nothing waits for it. When it fails, the page keeps the package it had.
    const packageRead = deliveryService.getPublicDeliveryByToken(token).catch(() => undefined);
    try {
      const rideData = await rideService.getPublicRideByShareToken(token);
      if (linkDeadRef.current) return;
      if (!rideData) {
        killLink();
        return;
      }
      const read: UsedRead = { order, driverSince: millis(rideData.accepted_at) };
      const newest = newestRef.current;
      const late = order < newest.order;
      const ended = ENDED_STATUSES.includes(rideData.status);
      // An end is news however late it arrives. Anything else is dropped when a newer full read is
      // on screen, or when it names the driver of before: that plate is not the one coming.
      if (ended) endedRef.current = true;
      else if (order < shownRef.current.order || (late && read.driverSince !== newest.driverSince)) return;
      if (!late) newestRef.current = read;
      shownRef.current = read;
      setRide((prev) => keepEnded(prev, late && !ended && prev ? { ...rideData, ...liveFields(prev) } : rideData));
      setFailed(false);
      void packageRead.then((data) => {
        if (linkDeadRef.current || order !== shownRef.current.order) return;
        setPackageFailed(data === undefined);
        if (data !== undefined) setDelivery(data);
      });
    } catch {
      if (!linkDeadRef.current) setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [token, t, killLink]);

  // The STATIC info (driver, vehicle, addresses, route endpoints). Live status
  // + driver position come from the poll below, which asks for this again when
  // another driver takes the ride.
  useEffect(() => {
    fetchRide();
  }, [fetchRide]);

  const retry = async () => {
    setRetrying(true);
    await fetchRide();
    setRetrying(false);
  };

  // Safety forensics: record that this share link was opened (mig 00473).
  // Fire-and-forget; the RPC ignores tokens that don't resolve to a ride
  // and its absence (migration not applied) must never break the page.
  useEffect(() => {
    if (!token) return;
    try {
      getSupabaseClient()
        .rpc('log_share_access', {
          p_token: token,
          p_user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
        })
        .then(() => {}, () => {});
    } catch { /* best-effort */ }
  }, [token]);

  // ── Live tracking via polling ──────────────────────────────────────
  // The shared page used to subscribe to a `ride-driver-location-*`
  // broadcast channel + rideService.subscribeToRide. Both are dead:
  //   - The driver's GPS loop writes ride_location_events via the
  //     update_driver_position RPC and emits NO broadcast (BUG-275).
  //   - subscribeToRide is a no-op stub (BUG-277, realtime removed).
  // Result: the car never moved and the stepper was frozen.
  //
  // Fix: poll the token-gated get_shared_trip_state RPC every 3s — the
  // canonical post-BUG-277 pattern. One small request returns ride
  // status (drives the stepper) + the latest driver GPS sample. Stops
  // once the ride reaches a terminal state, whoever saw it: the poll or fetchRide,
  // which runs again on a language change. While the photo of a delivery or the shop that sent it is
  // on screen it goes on, more slowly: they are all that is left for a dead link to take away.
  const rideEnded = ride ? ENDED_STATUSES.includes(ride.status) : false;
  const deliveryPhoto = ride?.status === 'completed' ? finalDelivery?.delivery_photo_url : null;
  const pollMs = !ride || linkDead ? null : !rideEnded ? POLL_MS : deliveryPhoto || business ? PHOTO_CHECK_MS : null;
  useEffect(() => {
    if (pollMs === null) return;
    const isTerminalStatus = (s: string) => ENDED_STATUSES.includes(s);

    let cancelled = false;
    let readingDriver = false;

    // `interval` is declared below; poll reads it only after its first await, when it is set.
    const poll = async () => {
      const order = ++startedRef.current;
      try {
        const state = await rideService.getSharedTripState(token);
        if (linkDeadRef.current) return;
        // Before anything else, whenever it arrives and however the ride is by then.
        if (!state) {
          // The link answers nothing any more: whoever shared it stopped sharing. The poll and the
          // full read look for the token in the same way, so there is nothing left to confirm.
          killLink();
          return;
        }
        if (cancelled || endedRef.current) return;
        // An older poll answers after a newer read. Only an end is still news.
        if (order < newestRef.current.order && !isTerminalStatus(state.status)) return;
        setFailedReads(0);
        if (isTerminalStatus(state.status)) endedRef.current = true;
        // The ride went back to searching, or another driver has it. The name and the plate on
        // screen are of the one before, and whoever waits gets into the car with that plate.
        const searching = state.status === 'searching';
        const driverSince = searching ? null : millis(state.accepted_at);
        const otherDriver = !endedRef.current && driverSince !== shownRef.current.driverSince;
        newestRef.current = { order: Math.max(order, newestRef.current.order), driverSince };
        setRide((prev) => (prev ? keepEnded(prev, {
          ...prev,
          ...(otherDriver || searching ? NO_DRIVER : null),
          ...liveFields(state),
        }) : prev));
        if (state.driver_location && !searching && !endedRef.current) {
          setDriverSample({
            lat: state.driver_location.latitude,
            lng: state.driver_location.longitude,
            heading: state.driver_heading,
            driverSince,
          });
        }
        if (isTerminalStatus(state.status)) {
          clearInterval(interval);
        } else if (otherDriver) {
          if (searching) {
            shownRef.current = { ...shownRef.current, driverSince: null };
          } else if (!readingDriver) {
            // It leaves shownRef on the driver it read: a read that fails is tried again.
            readingDriver = true;
            await fetchRide();
            readingDriver = false;
          }
        }
      } catch {
        // Keep the last known state and try again on the next tick.
        if (!cancelled) setFailedReads((n) => n + 1);
      }
    };

    poll(); // immediate first sample
    const interval = setInterval(poll, pollMs);
    return () => { cancelled = true; clearInterval(interval); };
  }, [ride?.id, pollMs, token]);

  // The stops of the trip under way: the poll does not bring them, so one that was added, or that the
  // driver left behind, never got here.
  const readsStops = !!ride && !rideEnded && ride.status !== 'searching' && !linkDead;
  useEffect(() => {
    if (!readsStops) return;
    let latest = 0;
    const interval = setInterval(() => {
      if (document.hidden) return;
      const mine = ++latest;
      const order = ++startedRef.current;
      rideService.getSharedRideWaypoints(token).then((waypoints) => {
        // A newer answer, or the full read of another driver, already said it.
        if (mine !== latest || order < shownRef.current.order) return;
        setRide((prev) => (!prev || JSON.stringify(prev.waypoints) === JSON.stringify(waypoints) ? prev : { ...prev, waypoints }));
      }, () => { /* the ones on screen stay, and the next tick asks again */ });
    }, STOPS_READ_MS);
    return () => { latest = -1; clearInterval(interval); };
  }, [readsStops, token]);

  // The driver takes the photo of the delivery right before completing it, and
  // fetchRide reads the ride and the delivery at the same time: its delivery can be
  // from before the photo even when its ride is already completed. So the photo comes
  // only from a read that starts once the ride is known to be completed. That one, and the package
  // that fetchRide could not read, are asked for every 3s until they answer, and then no more.
  const completed = ride?.status === 'completed';
  const needsPackage = !linkDead && (completed ? finalDelivery === undefined : packageFailed);
  useEffect(() => {
    if (!needsPackage) return;
    let cancelled = false;
    const read = async () => {
      try {
        const data = await deliveryService.getPublicDeliveryByToken(token);
        if (cancelled) return;
        setDelivery(data);
        setPackageFailed(false);
        if (completed) setFinalDelivery(data);
      } catch {
        /* best-effort: the next tick tries again */
      }
    };
    if (completed) read();
    const interval = setInterval(read, POLL_MS);
    return () => { cancelled = true; clearInterval(interval); };
  }, [needsPackage, completed, token]);

  // Only a delivery can be of a business, so a passenger ride never asks. TriciGo staff can correct the
  // name of the shop, or take it out, with the page open: it is read again when the delivery moves on and
  // when the person comes back to the page. A read that fails is tried again, and leaves the name there.
  const asksShop = !!(finalDelivery ?? delivery) && !linkDead;
  const rideStatus = ride?.status;
  useEffect(() => {
    if (!asksShop) return;
    let cancelled = false;
    let started = 0;
    let answered = 0;
    let wanted = 1;
    const read = async () => {
      const mine = ++started;
      try {
        const found = await deliveryService.getDeliveryBusinessByToken(token);
        if (cancelled || mine < answered) return;
        answered = mine;
        setBusiness(found);
      } catch {
        /* best-effort: the next tick tries again */
      }
    };
    const readAgain = () => {
      wanted = started + 1;
      read();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') readAgain(); };
    read();
    const interval = setInterval(() => { if (answered < wanted) read(); }, POLL_MS);
    window.addEventListener('focus', readAgain);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('focus', readAgain);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [asksShop, rideStatus, token]);
  const shopName = business && (business.name ?? t('track.sent_by_business'));

  if (loading && !linkDead) return <TrackLoading>{t('track.loading', { defaultValue: 'Cargando viaje...' })}</TrackLoading>;

  // A read that failed with the ride on screen leaves it there: the live line says it is old.
  // The notice is translated here (TG-351): a read that started in another language and answers
  // last does not bring that language back.
  if (linkDead || !ride) {
    return (
      <TrackUnavailable
        message={linkDead ? t('track.invalid_link', { defaultValue: 'Enlace de seguimiento no válido o expirado.' })
          : failed ? t('track.error_loading', { defaultValue: 'Error al cargar el viaje.' })
          : t('track.not_found', { defaultValue: 'Viaje no encontrado.' })}
        onRetry={!linkDead && failed ? () => { void retry(); } : undefined}
        retrying={retrying}
        back={t('track.go_tricigo', { defaultValue: '← Ir a TriciGo' })}
      />
    );
  }

  /* ── The ride is over (TG-131): no route, no driver and nothing left to share.
        Whoever receives a delivery still sees its photo while the link is valid. ── */
  if (rideEnded) {
    const detail = ride.status === 'canceled' ? t('track.trip_ended_canceled')
      : ride.status !== 'completed' ? null
      : finalDelivery ?? delivery ? t('track.trip_ended_delivery')
      : t('track.trip_ended_completed');
    return (
      <main className="track-page track-state">
        <h1 className="track-panel-title">{t('track.trip_ended')}</h1>
        {detail && <p>{detail}</p>}
        {shopName && <p>{t('track.sent_by')} <strong>{shopName}</strong></p>}
        {deliveryPhoto && <img data-photo src={deliveryPhoto} alt={t('track.delivery_photo_alt')} />}
        <Link href="/" className="track-back-link">{t('track.go_tricigo')}</Link>
      </main>
    );
  }

  const shareUrl = buildShareUrl(token);
  const shareText = delivery ? t('track.share_message_delivery', { url: shareUrl }) : t('track.share_message_ride', { url: shareUrl });
  const stale = failedReads >= STALE_AFTER_FAILURES;
  const driverLocation = driverSample && ride.status !== 'searching' && driverSample.driverSince === millis(ride.accepted_at)
    ? driverSample : null;
  const drawnSince = driverLocation ? driverLocation.driverSince : null;
  if (drawnSince !== drawnRef.current.driverSince) {
    const another = drawnSince !== null && drawnRef.current.driverSince !== null;
    drawnRef.current = { driverSince: drawnSince, map: drawnRef.current.map + (another ? 1 : 0) };
  }

  return (
    <main className="track-page">
      <MapThemeStyle />
      <div className="track-layout">
        <div className="track-map-hero">
          <TrackingMap
            key={drawnRef.current.map}
            pickupLat={ride.pickup_location?.latitude ?? 0}
            pickupLng={ride.pickup_location?.longitude ?? 0}
            dropoffLat={ride.dropoff_location?.latitude ?? 0}
            dropoffLng={ride.dropoff_location?.longitude ?? 0}
            driverLat={driverLocation?.lat}
            driverLng={driverLocation?.lng}
            driverHeading={driverLocation?.heading ?? undefined}
            vehicleType={rideDriverMarkerType(ride.service_type, ride.vehicle_type) ?? serviceMarkerType(ride.service_type)}
            service={ride.service_type}
            waypoints={ride.waypoints}
            rideStatus={ride.status}
            style={{ width: '100%', height: '100%', borderRadius: 0 }}
          />
        </div>

        <TrackPanel>
          <h1 className="track-panel-title">
            {delivery
              ? t('track.title_delivery', { defaultValue: 'Seguimiento de envío' })
              : t('track.title', { defaultValue: 'Seguimiento de viaje' })}
          </h1>

          <RideStatusCard status={ride.status} reader={{ kind: 'viewer' }} delivery={!!delivery} />

          {/* First name only, for privacy. */}
          {ride.driver_first_name && (
            <DriverCard
              label={t('track.driver')}
              name={ride.driver_first_name}
              rating={ride.driver_rating}
              vehicle={[ride.vehicle_color, ride.vehicle_make, ride.vehicle_model]}
              plate={ride.vehicle_plate}
            />
          )}

          <RouteCard
            from={shownAddress(ride.pickup_address) || t('track.pickup_point', { defaultValue: 'Punto de recogida' })}
            to={shownAddress(ride.dropoff_address) || t('track.dropoff_point', { defaultValue: 'Punto de destino' })}
          />

          {/* How long the ride takes, not when the driver arrives (no fare for privacy) */}
          {ride.estimated_duration_s > 0 && (
            <section className="track-card">
              <p className="track-row">
                <span>{t('track.trip_duration_label')}</span>
                <strong>~{Math.ceil(ride.estimated_duration_s / 60)} min</strong>
              </p>
            </section>
          )}

          {delivery && (
            <section className="track-card">
              <h2 className="track-card-title">{t('book.delivery_title', { defaultValue: 'Detalles del envío' })}</h2>
              <div className="track-package">
                {shopName && <p className="track-row"><span>{t('track.sent_by')}</span><strong>{shopName}</strong></p>}
                {delivery.recipient_first_name && (
                  <p className="track-row"><span>{t('track.recipient', { defaultValue: 'Destinatario' })}</span><strong>{delivery.recipient_first_name}</strong></p>
                )}
                {delivery.package_description && (
                  <p className="track-row"><span>{t('track.package', { defaultValue: 'Paquete' })}</span><strong>{delivery.package_description}</strong></p>
                )}
                {delivery.package_category && (
                  <p className="track-text">{t(`book.category_${delivery.package_category}`, { defaultValue: delivery.package_category.replace(/_/g, ' ') })}</p>
                )}
              </div>
              {(delivery.pickup_photo_url || delivery.delivery_photo_url) && (
                <div className="track-photos">
                  {delivery.pickup_photo_url && (
                    <figure>
                      <figcaption className="track-label">{t('track.photo_pickup', { defaultValue: 'Foto recogida' })}</figcaption>
                      <img src={delivery.pickup_photo_url} alt={t('track.photo_pickup', { defaultValue: 'Foto recogida' })} />
                    </figure>
                  )}
                  {delivery.delivery_photo_url && (
                    <figure>
                      <figcaption className="track-label">{t('track.photo_delivery', { defaultValue: 'Foto entrega' })}</figcaption>
                      <img src={delivery.delivery_photo_url} alt={t('track.photo_delivery', { defaultValue: 'Foto entrega' })} />
                    </figure>
                  )}
                </div>
              )}
            </section>
          )}

          <div className="track-actions">
            <div className="track-buttons" style={{ marginTop: 0 }}>
              <button type="button" className="track-btn" disabled={copying} onClick={() => { void share(() => copyText(shareUrl)); }}>
                <LinkIcon size={18} />
                {copyOutcome === 'copied' ? t('track.copied', { defaultValue: 'Copiado' }) : t('track.share_link', { defaultValue: 'Copiar enlace' })}
              </button>
              <a
                className="track-btn"
                href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <WhatsAppIcon size={18} />
                WhatsApp
              </a>
            </div>
            <p role="status" className="sr-only">{copyOutcome === 'copied' ? t('track.share_link_copied') : ''}</p>
            {copyOutcome === 'failed' && (
              <div role="alert" className="track-text">
                <p>{t('track.share_link_manual')}</p>
                <p style={{ userSelect: 'all', overflowWrap: 'anywhere' }}>{shareUrl}</p>
              </div>
            )}
          </div>

          <div className="track-live">
            <span role="status">
              {!stale && <span className="track-live-dot" aria-hidden="true" />}
              {stale ? t('track.live_stale') : t('track.live_updates', { defaultValue: 'Actualizando en tiempo real' })}
            </span>
          </div>

          <Link href="/book" className="track-back-link" style={{ alignSelf: 'center' }}>{t('track.cta_book', { defaultValue: 'Pide tu viaje con TriciGo' })}</Link>
        </TrackPanel>
      </div>
    </main>
  );
}
