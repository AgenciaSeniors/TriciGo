'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useTranslation } from '@tricigo/i18n/web';
import { rideService, deliveryService, getSupabaseClient } from '@tricigo/api';
import type { DeliveryBusiness, PublicDeliveryView } from '@tricigo/api';
import type { SharedRideView, RideStatus } from '@tricigo/types';
import { rideDriverMarkerType, serviceMarkerType } from '@tricigo/utils';
import { MapLoading } from '@/components/MapStatus';
import { MapThemeStyle } from '@/components/MapThemeStyle';
import { shareOrCopy } from '@/lib/rideShare';
import { TrackPanel } from '../../TrackPanel';
import '../../[id]/track.css';
import { useShownAddress } from '@/lib/useShownAddress';

const TrackingMap = dynamic(() => import('../../TrackingMap'), { ssr: false, loading: () => <MapLoading /> });

/* ── SVG Icons ── */
const IconCheck = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
);
const IconX = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></svg>
);
const IconStar = ({ filled }: { filled: boolean }) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill={filled ? '#F59E0B' : 'none'} stroke={filled ? '#F59E0B' : '#d1d5db'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>
);
const IconShare = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
);
const IconWhatsApp = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" /></svg>
);

/* ── Status Steps ── */
function useStatusSteps() {
  const { t } = useTranslation('web');
  return useMemo(() => [
    { key: 'searching' as RideStatus, label: t('track.step_searching', { defaultValue: 'Buscando conductor' }), stepNumber: 1 },
    { key: 'accepted' as RideStatus, label: t('track.step_accepted', { defaultValue: 'Conductor asignado' }), stepNumber: 2 },
    { key: 'driver_en_route' as RideStatus, label: t('track.step_en_route', { defaultValue: 'En camino a recogerte' }), stepNumber: 3 },
    { key: 'arrived_at_pickup' as RideStatus, label: t('track.step_arrived', { defaultValue: 'Llegó al punto' }), stepNumber: 4 },
    { key: 'in_progress' as RideStatus, label: t('track.step_in_progress', { defaultValue: 'Viaje en curso' }), stepNumber: 5 },
    { key: 'arrived_at_destination' as RideStatus, label: t('track.step_at_destination', { defaultValue: 'En destino' }), stepNumber: 6 },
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

/** A ride in one of these is over: its link says so and shows nothing else. */
const ENDED_STATUSES: readonly string[] = ['completed', 'canceled', 'disputed'];

/**
 * The ride to show after an answer arrives. Answers can arrive out of order (a poll
 * started before the end can answer after it), so once this page showed the ride
 * ended, that is final: an older answer never brings it back. An end that arrives
 * late still wins over a ride under way.
 */
function keepEnded(prev: SharedRideView | null, next: SharedRideView): SharedRideView {
  return prev?.id === next.id && ENDED_STATUSES.includes(prev.status) ? prev : next;
}

/* ── Main Page ── */
export default function SharedTrackingPage() {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const params = useParams();
  const token = params.token as string;
  const [ride, setRide] = useState<SharedRideView | null>(null);
  // undefined: not read yet, or it could not be read; null: a passenger ride.
  const [delivery, setDelivery] = useState<PublicDeliveryView | null | undefined>(undefined);
  // The delivery as read AFTER this page knew the ride was completed, the only read that
  // surely has the photo of the delivery. undefined: not read yet; null: not a delivery.
  const [finalDelivery, setFinalDelivery] = useState<PublicDeliveryView | null | undefined>(undefined);
  // The shop that sends it, when the delivery is a shipment of a business. undefined: not read yet.
  const [business, setBusiness] = useState<DeliveryBusiness | null | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  // Which notice to show, translated while rendering (TG-351): a read that started in
  // another language and answers last does not bring that language back.
  const [error, setError] = useState<'invalid_link' | 'error_loading' | null>(null);
  const [driverLocation, setDriverLocation] = useState<{ lat: number; lng: number; heading: number | null } | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const statusSteps = useStatusSteps();
  // Set as soon as an answer says the ride ended: answers of polls already on their
  // way are dropped from then on, so neither the ride nor the driver on the map move.
  const endedRef = useRef(false);

  const fetchRide = useCallback(async () => {
    try {
      // Fetch ride + (optional) delivery details in parallel — the latter
      // resolves to null for passenger rides, which is the only signal
      // the page needs to decide whether to render the package card.
      const [rideData, deliveryData] = await Promise.all([
        rideService.getPublicRideByShareToken(token),
        deliveryService.getPublicDeliveryByToken(token).catch(() => undefined),
      ]);
      if (rideData) {
        // A late answer (this runs again when the language changes) does not reopen a ride
        // the poll already saw end.
        if (ENDED_STATUSES.includes(rideData.status)) endedRef.current = true;
        setRide((prev) => keepEnded(prev, rideData));
        if (deliveryData !== undefined) setDelivery(deliveryData);
      } else {
        setError('invalid_link');
      }
    } catch {
      setError('error_loading');
    } finally {
      setLoading(false);
    }
  }, [token, t]);

  // One-time fetch of the STATIC info (driver, vehicle, addresses, route
  // endpoints). Live status + driver position come from the poll below.
  useEffect(() => {
    fetchRide();
  }, [fetchRide]);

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

  // Only a delivery can be of a business, so a passenger ride never asks. A read that fails is tried
  // again every 3s: without the answer, an open page would not close when the shop revokes the link.
  const needsBusiness = ride !== null && delivery !== null && business === undefined;
  useEffect(() => {
    if (!needsBusiness) return;
    let cancelled = false;
    const read = async () => {
      try {
        const found = await deliveryService.getDeliveryBusinessByToken(token);
        if (!cancelled) setBusiness(found);
      } catch {
        /* best-effort: the next tick tries again */
      }
    };
    read();
    const interval = setInterval(read, 3000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [needsBusiness, token]);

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
  // which runs again on a language change. The effect depends on `rideEnded`, so the
  // end clears the interval in the cleanup in both cases.
  const rideEnded = ride ? ENDED_STATUSES.includes(ride.status) : false;
  const isBusiness = !!business;
  useEffect(() => {
    if (!ride || rideEnded) return;
    const isTerminalStatus = (s: string) => ENDED_STATUSES.includes(s);

    let cancelled = false;

    // `interval` is declared below; poll reads it only after its first await, when it is set.
    const poll = async () => {
      try {
        const state = await rideService.getSharedTripState(token);
        // The link of a business shipment lasts until after the delivery, so no answer means that the
        // shop revoked it: a page with the parcel on its way stops showing where the driver was. Any
        // other ride gets a new link when it completes, and its page keeps what it had.
        if (!state && isBusiness && !cancelled && !(await rideService.getPublicRideByShareToken(token)) && !cancelled) {
          setRide(null);
          setDriverLocation(null);
          setError('invalid_link');
          return;
        }
        if (cancelled || !state || endedRef.current) return;
        if (isTerminalStatus(state.status)) endedRef.current = true;
        setRide((prev) => (prev ? keepEnded(prev, {
          ...prev,
          status: state.status,
          accepted_at: state.accepted_at,
          pickup_at: state.pickup_at,
          arrived_at_destination_at: state.arrived_at_destination_at,
          completed_at: state.completed_at,
          canceled_at: state.canceled_at,
        }) : prev));
        if (state.driver_location && !endedRef.current) {
          setDriverLocation({
            lat: state.driver_location.latitude,
            lng: state.driver_location.longitude,
            heading: state.driver_heading,
          });
        }
        if (isTerminalStatus(state.status)) {
          clearInterval(interval);
        }
      } catch {
        /* best-effort — keep last known state, retry next tick */
      }
    };

    poll(); // immediate first sample
    const interval = setInterval(poll, 3000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [ride?.id, rideEnded, isBusiness, token]);

  // The driver takes the photo of the delivery right before completing it, and
  // fetchRide reads the ride and the delivery at the same time: its delivery can be
  // from before the photo even when its ride is already completed. So the photo comes
  // only from a read that starts once the ride is known to be completed, repeated
  // every 3s while it fails.
  const needsFinalDelivery = ride?.status === 'completed' && finalDelivery === undefined;
  useEffect(() => {
    if (!needsFinalDelivery) return;
    let cancelled = false;
    const read = async () => {
      try {
        const data = await deliveryService.getPublicDeliveryByToken(token);
        if (!cancelled) setFinalDelivery(data);
      } catch {
        /* best-effort: the next tick tries again */
      }
    };
    read();
    const interval = setInterval(read, 3000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [needsFinalDelivery, token]);

  /* ── Loading State ── */
  if (loading) {
    return (
      <div className="track-page" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ width: 40, height: 40, border: '3px solid var(--border)', borderTopColor: 'var(--primary)', borderRadius: '50%', animation: 'spin 0.6s linear infinite', margin: '0 auto 16px' }} />
          <h1 className="sr-only">{t('track.title', { defaultValue: 'Seguimiento de viaje' })}</h1>
          <p style={{ color: 'var(--text-tertiary)', fontSize: 'var(--text-sm)' }}>{t('track.loading', { defaultValue: 'Cargando viaje...' })}</p>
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
        <h1 className="sr-only">{t('track.title', { defaultValue: 'Seguimiento de viaje' })}</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-base)' }}>{error === 'invalid_link' ? t('track.invalid_link', { defaultValue: 'Enlace de seguimiento no válido o expirado.' })
          : error === 'error_loading' ? t('track.error_loading', { defaultValue: 'Error al cargar el viaje.' })
          : t('track.not_found', { defaultValue: 'Viaje no encontrado.' })}</p>
        <Link href="/" className="track-back-link">{t('track.go_tricigo', { defaultValue: '← Ir a TriciGo' })}</Link>
      </div>
    );
  }

  const sentBy = business && (
    <p style={{ margin: '0 0 6px', fontSize: 'var(--text-sm)' }}>
      <span style={{ color: 'var(--text-tertiary)' }}>{t('track.sent_by')}:</span>{' '}
      <strong>{business.name ?? t('track.sent_by_business')}</strong>
    </p>
  );

  /* ── The ride is over (TG-131): no route, no driver and nothing left to share.
        Whoever receives a delivery still sees its photo while the link is valid. ── */
  if (ENDED_STATUSES.includes(ride.status)) {
    const detail = ride.status === 'canceled' ? t('track.trip_ended_canceled')
      : ride.status !== 'completed' ? null
      : finalDelivery ?? delivery ? t('track.trip_ended_delivery')
      : t('track.trip_ended_completed');
    const deliveryPhoto = ride.status === 'completed' ? finalDelivery?.delivery_photo_url : null;
    return (
      <div className="track-page" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, textAlign: 'center' }}>
        <h1 className="track-panel-title">{t('track.trip_ended')}</h1>
        {detail && <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 'var(--text-base)' }}>{detail}</p>}
        {sentBy}
        {deliveryPhoto && (
          <img
            src={deliveryPhoto}
            alt={t('track.delivery_photo_alt')}
            style={{ maxWidth: 'min(100%, 420px)', maxHeight: '60vh', objectFit: 'contain', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }}
          />
        )}
        <Link href="/" className="track-back-link">{t('track.go_tricigo')}</Link>
      </div>
    );
  }

  const currentStepIdx = statusSteps.findIndex((s) => s.key === ride.status);

  const pickupLat = ride.pickup_location?.latitude ?? 0;
  const pickupLng = ride.pickup_location?.longitude ?? 0;
  const dropoffLat = ride.dropoff_location?.latitude ?? 0;
  const dropoffLng = ride.dropoff_location?.longitude ?? 0;

  const statusBadgeClass = ride.status === 'searching' ? 'track-status-badge--searching'
    : 'track-status-badge--active';

  const statusLabel = statusSteps.find((step) => step.key === ride.status)?.label;

  const shareUrl = typeof window !== 'undefined' ? window.location.href : '';

  const handleShare = async () => {
    if ((await shareOrCopy({ title: 'TriciGo', text: shareUrl })) !== 'copied') return;
    setShareCopied(true);
    setTimeout(() => setShareCopied(false), 2000);
  };

  return (
    <div className="track-page track-page--shared">
      <MapThemeStyle />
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
            driverHeading={driverLocation?.heading ?? undefined}
            vehicleType={rideDriverMarkerType(ride.service_type, ride.vehicle_type) ?? serviceMarkerType(ride.service_type)}
            waypoints={ride.waypoints}
            rideStatus={ride.status}
            style={{ width: '100%', height: '100%', borderRadius: 0 }}
          />
        </div>

        {/* ═══ RIGHT: Info Panel ═══ */}
        <TrackPanel>
          {/* Shared branding */}
          <div style={{ textAlign: 'center', paddingBottom: 4 }}>
            <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 800, margin: 0 }}>
              Trici<span style={{ color: 'var(--primary-text)' }}>Go</span>
            </h2>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}>
              {t('track.shared_tracking', { defaultValue: 'Seguimiento compartido' })}
            </span>
          </div>

          <div className="track-panel-header">
            <div>
              <h1 className="track-panel-title">
                {t('track.title', { defaultValue: 'Seguimiento de viaje' })}
              </h1>
              <span className="track-panel-id">ID: {ride.id.slice(0, 8)}</span>
            </div>
            <span className={`track-status-badge ${statusBadgeClass}`}>{statusLabel}</span>
          </div>

          <div className="track-card">
            <StatusStepper steps={statusSteps} currentIdx={currentStepIdx} />
          </div>

          {/* Route Card — exact pickup / dropoff addresses */}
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
                  <div className="track-route-address">
                    {shownAddress(ride.pickup_address) || t('track.pickup_point', { defaultValue: 'Punto de recogida' })}
                  </div>
                </div>
                <div>
                  <div className="track-route-label">{t('track.to', { defaultValue: 'Hasta' })}</div>
                  <div className="track-route-address">
                    {shownAddress(ride.dropoff_address) || t('track.dropoff_point', { defaultValue: 'Punto de destino' })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Delivery card — only when this ride is cargo */}
          {delivery && (
            <div className="track-card">
              <div className="track-route-label" style={{ marginBottom: 10 }}>
                {t('track.delivery_package', { defaultValue: 'Tu envío' })}
              </div>
              {sentBy}
              {delivery.recipient_first_name && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: 'var(--text-sm)' }}>
                  <span style={{ color: 'var(--text-tertiary)' }}>
                    {t('track.recipient', { defaultValue: 'Destinatario' })}:
                  </span>
                  <strong>{delivery.recipient_first_name}</strong>
                </div>
              )}
              {delivery.package_description && (
                <div style={{ fontSize: 'var(--text-sm)', marginBottom: 6 }}>
                  <span style={{ color: 'var(--text-tertiary)' }}>
                    {t('track.package', { defaultValue: 'Paquete' })}:
                  </span>{' '}
                  {delivery.package_description}
                </div>
              )}
              {delivery.package_category && (
                <div style={{ display: 'inline-block', padding: '2px 8px', background: 'rgba(255,77,0,0.08)', color: 'var(--primary-text)', borderRadius: 'var(--radius-sm)', fontSize: 'var(--text-xs)', fontWeight: 600, textTransform: 'capitalize', marginBottom: 8 }}>
                  {t(`book.category_${delivery.package_category}`, { defaultValue: delivery.package_category.replace(/_/g, ' ') })}
                </div>
              )}
              {(delivery.pickup_photo_url || delivery.delivery_photo_url) && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
                  {delivery.pickup_photo_url && (
                    <div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginBottom: 4 }}>
                        {t('track.pickup_photo', { defaultValue: 'Recogida' })}
                      </div>
                      <img
                        src={delivery.pickup_photo_url}
                        alt={t('track.pickup_photo', { defaultValue: 'Recogida' })}
                        style={{ width: '100%', height: 100, objectFit: 'cover', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }}
                      />
                    </div>
                  )}
                  {delivery.delivery_photo_url && (
                    <div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginBottom: 4 }}>
                        {t('track.delivery_photo', { defaultValue: 'Entrega' })}
                      </div>
                      <img
                        src={delivery.delivery_photo_url}
                        alt={t('track.delivery_photo', { defaultValue: 'Entrega' })}
                        style={{ width: '100%', height: 100, objectFit: 'cover', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Driver Card — first name only for privacy */}
          {ride.driver_first_name && (
            <div className="track-card">
              <div className="track-route-label" style={{ marginBottom: 10 }}>{t('track.your_driver', { defaultValue: 'Tu conductor' })}</div>
              <div className="track-driver">
                <div className="track-driver-avatar">
                  {ride.driver_first_name.charAt(0).toUpperCase()}
                </div>
                <div className="track-driver-info">
                  <div className="track-driver-name">{ride.driver_first_name}</div>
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
            </div>
          )}

          {/* How long the ride takes, not when the driver arrives (no fare for privacy) */}
          {ride.estimated_duration_s > 0 && (
            <div className="track-card">
              <div className="track-fare">
                <span className="track-fare-label">
                  {t('track.trip_duration_label')}
                </span>
                <span className="track-fare-amount">
                  ~{Math.ceil(ride.estimated_duration_s / 60)} min
                </span>
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="track-actions">
            <button className="track-action-btn track-action-btn--share" onClick={handleShare}>
              <IconShare />
              {shareCopied ? t('track.copied', { defaultValue: 'Copiado' }) : t('track.share_link', { defaultValue: 'Copiar enlace' })}
            </button>
            <a
              className="track-action-btn track-action-btn--whatsapp"
              href={`https://wa.me/?text=${encodeURIComponent(`Sigue mi viaje en TriciGo: ${shareUrl}`)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <IconWhatsApp />
              WhatsApp
            </a>
          </div>

          {/* Live indicator */}
          <div className="track-live">
            <div className="track-live-dot" />
            {t('track.live_updates', { defaultValue: 'Actualizando en tiempo real' })}
          </div>

          {/* Powered-by footer */}
          <div className="track-powered-by">
            <span>Powered by</span>
            <span className="track-powered-logo">Trici<span>Go</span></span>
          </div>
        </TrackPanel>
      </div>
    </div>
  );
}
