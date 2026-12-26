'use client';

// ============================================================
// TriciGo Admin — /admin/live-map — Unified live operations map
//
// Single map with two toggleable layers:
//  - Conductores (drivers): every driver online + approved + located,
//    color-coded by state (idle / en route / in progress / on break / no signal).
//    Source: admin_get_online_fleet() RPC (enriched with vehicles.type).
//    Realtime on driver_profiles UPDATE + 30s polling. Rendered as the
//    top-down VEHICLE on a white badge whose ring carries the state
//    color (DriverVehicleMarker), falling back to a solid dot when the
//    vehicle type is unknown.
//  - Viajes (rides): active rides by status (searching / accepted /
//    driver_en_route / arrived_at_pickup / in_progress) at their pickup
//    location. Source: adminService.getRides() per status, 30s polling.
//    Rendered as HOLLOW rings + a list table below the map.
//
// This page replaces the former separate /admin/fleet page (PR-MAP-1):
// both maps were the same surface conceptually, so they were merged.
//
// Stack: react-leaflet (SSR-disabled), over Mapbox's tiles (PanelTiles).
// ============================================================

import { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { adminService, getSupabaseClient, parsePostgisPoint } from '@tricigo/api';
import type { Ride, OnlineFleetDriver, VehicleType } from '@tricigo/types';
import dynamic from 'next/dynamic';
import { hasRecentSignal } from '@tricigo/utils';
import { markerSizeForZoom } from './markerSize';
import { SERVICE_TYPE_LABEL, labelFor, otherLabel } from '@/lib/labels';
import { StatusBadge } from '@/components/data/StatusBadge';

// TG-155: filter chips in the panel's look. The state color is the dot (as
// on the map); the label stays ink, and the chosen chip gets the primary
// border and tint (the old colored label on its own tint fell under 2:1).
const chipClass = 'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium text-ink transition-colors';
const CHIP_OFF = 'border-line bg-surface hover:bg-surface-sunken';
const CHIP_ON = 'border-primary-500 bg-primary-500/[0.08]';

// Dynamically import Leaflet components (no SSR)
const MapContainer = dynamic(
  () => import('react-leaflet').then((m) => m.MapContainer),
  { ssr: false },
);
// Mapbox's tiles in the panel's theme, with its logo and attribution.
const PanelTilesDynamic = dynamic(() => import('@/components/maps/PanelTiles'), { ssr: false });
const CircleMarkerDynamic = dynamic(
  () => import('react-leaflet').then((m) => m.CircleMarker),
  { ssr: false },
);
const PopupDynamic = dynamic(
  () => import('react-leaflet').then((m) => m.Popup),
  { ssr: false },
);
// Vehicle-on-badge marker for drivers with a known vehicle type.
// Imports `leaflet` at module level, hence its own ssr:false chunk.
const DriverVehicleMarkerDynamic = dynamic(
  () => import('./DriverVehicleMarker'),
  { ssr: false },
);
// Reports the map's zoom up so marker size can follow it (markerSize.ts).
const MapZoomWatcherDynamic = dynamic(
  () => import('./MapZoomWatcher'),
  { ssr: false },
);

const MapFitBoundsDynamic = dynamic(() => import('@/components/maps/MapFitBounds'), { ssr: false });

// ---- Rides layer ----
// For dots and markers, never for text: on its own tint it was between 1.6:1 and 3.7:1.
const STATUS_COLORS: Record<string, string> = {
  searching: '#EAB308',     // yellow
  accepted: '#3B82F6',      // blue
  driver_en_route: '#3B82F6',
  arrived_at_pickup: '#8B5CF6', // purple
  in_progress: '#22C55E',   // green
  arrived_at_destination: '#14B8A6', // teal — last leg, distinct from both
};

/* `arrived_at_destination` was missing here, and this list is what the poll
   below queries status by status — so a trip vanished from the live map the
   moment the driver reached the destination and only the driver marker stayed,
   which the code at getDriverState() already counts as on-a-trip. The map
   contradicted itself. It is an active state; it belongs. */
const ACTIVE_STATUSES = ['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'];

/** Map opens on the whole island. Shared with the marker-size seed so the
    first paint already uses the right tier (no mount-time size jump). */
const INITIAL_CENTER: [number, number] = [21.5, -79.5];
const INITIAL_ZOOM = 7;

// ---- Drivers layer ----
const DRIVER_STATES = ['idle', 'en_route', 'in_progress', 'on_break', 'no_signal'] as const;
type DriverState = (typeof DRIVER_STATES)[number];

// Record<DriverState, …> (not Record<string, …>) so a future state can't
// silently render colorless — same lesson as the ride-status map (#880).
const STATE_COLORS: Record<DriverState, string> = {
  in_progress: '#F97316',   // orange — ride en curso
  en_route: '#EAB308',      // yellow — yendo al pickup o aceptado
  on_break: '#9CA3AF',      // gray — pausa
  idle: '#22C55E',          // green — online sin ride
  no_signal: '#64748B',     // slate — la app no da señal hace más de 3 min
};

function getDriverState(d: OnlineFleetDriver): DriverState {
  // First: without a signal nobody knows what the driver is doing, and support cannot assign them
  // a ride. The popup still links the ride they had.
  if (!hasRecentSignal(d.last_heartbeat_at)) return 'no_signal';
  if (d.current_ride_status && (
    d.current_ride_status === 'arrived_at_pickup' ||
    d.current_ride_status === 'in_progress' ||
    d.current_ride_status === 'arrived_at_destination'
  )) return 'in_progress';
  if (d.current_ride_status && (
    d.current_ride_status === 'accepted' ||
    d.current_ride_status === 'driver_en_route'
  )) return 'en_route';
  if (d.is_on_break) return 'on_break';
  return 'idle';
}

function formatRelative(ts: string | null): string {
  if (!ts) return '—';
  const diffMs = Date.now() - new Date(ts).getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'hace segundos';
  if (diffMin < 60) return `hace ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `hace ${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  return `hace ${diffDay}d`;
}

export default function LiveMapPage() {
  const { t } = useTranslation('admin');

  // Rides layer state
  const [rides, setRides] = useState<Ride[]>([]);
  const [rideFilter, setRideFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  // TG-155: statuses whose last read failed. Their count is unknown, not 0, until a read succeeds.
  const [failedStatuses, setFailedStatuses] = useState<ReadonlySet<string>>(() => new Set());

  // Drivers layer state
  const [drivers, setDrivers] = useState<OnlineFleetDriver[]>([]);
  const [driverFilter, setDriverFilter] = useState<'all' | DriverState>('all');
  const [fleetUnavailable, setFleetUnavailable] = useState(false);
  // Flips once, after the first fleet read settles (data or error), so the
  // initial framing also covers a fleet answer that arrives after the rides.
  const [fleetSettled, setFleetSettled] = useState(false);
  // Without a fleet that was read there is no count: a failed read is not 0 drivers.
  const fleetKnown = fleetSettled && !fleetUnavailable;

  // Layer toggles (both on by default)
  const [showDrivers, setShowDrivers] = useState(true);
  const [showRides, setShowRides] = useState(true);
  const [fitAttempt, setFitAttempt] = useState(0);

  // Marker size follows the zoom: divIcons are fixed px, so a street-level
  // badge is kilometres wide at country zoom. Seeded with the map's initial
  // zoom below; MapZoomWatcher keeps it current.
  const [zoom, setZoom] = useState(INITIAL_ZOOM);
  const markerSize = useMemo(() => markerSizeForZoom(zoom), [zoom]);
  // Stable identity: MapZoomWatcher seeds on mount via a useEffect keyed
  // on this callback, so a new function each render would re-fire it.
  const handleZoomChange = useCallback((z: number) => setZoom(z), []);

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchRides = async () => {
    try {
      const allRides: Ride[] = [];
      const failed = new Set<string>();
      for (const status of ACTIVE_STATUSES) {
        try {
          const statusRides = await adminService.getRides({ status }, 0, 100);
          allRides.push(...statusRides);
        } catch {
          // One status failing leaves the others on the map; that status is shown as unavailable.
          failed.add(status);
        }
      }
      setRides(allRides);
      setFailedStatuses(failed);
    } catch {
      // Rides layer error is non-fatal; leave whatever we had.
    } finally {
      setLoading(false);
    }
  };

  // Non-fatal: a fleet RPC error must NOT blank the map or break the
  // rides layer. We just drop drivers to [] and surface a discreet note.
  const fetchFleet = async () => {
    try {
      const data = await adminService.getOnlineFleet();
      setDrivers(data);
      setFleetUnavailable(false);
    } catch {
      setDrivers([]);
      setFleetUnavailable(true);
    } finally {
      setFleetSettled(true);
    }
  };

  // Initial load + 30s fallback polling for both layers
  useEffect(() => {
    fetchRides();
    fetchFleet();
    intervalRef.current = setInterval(() => {
      fetchRides();
      fetchFleet();
    }, 30_000);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, []);

  // Realtime: refetch the fleet within ~1s when a driver changes
  // is_online / position / status (same pattern as the old /fleet page).
  useEffect(() => {
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel('admin-live-map-fleet')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'driver_profiles' },
        () => {
          fetchFleet();
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // ---- Derived (rides) ----
  const filteredRides = useMemo(
    () => (rideFilter === 'all' ? rides : rides.filter((r) => r.status === rideFilter)),
    [rides, rideFilter],
  );
  const rideStatusCounts = useMemo(
    () =>
      ACTIVE_STATUSES.reduce((acc, s) => {
        acc[s] = rides.filter((r) => r.status === s).length;
        return acc;
      }, {} as Record<string, number>),
    [rides],
  );
  const statusLabels: Record<string, string> = {
    searching: t('dashboard.status_searching', { defaultValue: 'Buscando' }),
    accepted: t('dashboard.status_accepted', { defaultValue: 'Aceptado' }),
    driver_en_route: t('dashboard.status_driver_en_route', { defaultValue: 'En camino' }),
    arrived_at_pickup: t('dashboard.status_arrived_at_pickup', { defaultValue: 'En punto' }),
    in_progress: t('dashboard.status_in_progress', { defaultValue: 'En progreso' }),
    // Both call sites below fall back to `?? ride.status`, so omitting this one
    // put a raw enum on the live map — and unlike the detail page's timeline,
    // here it names a ride that is still in flight.
    arrived_at_destination: t('dashboard.status_arrived_at_destination', { defaultValue: 'En destino' }),
  };

  // ---- Derived (drivers) ----
  const filteredDrivers = useMemo(
    () => (driverFilter === 'all' ? drivers : drivers.filter((d) => getDriverState(d) === driverFilter)),
    [drivers, driverFilter],
  );
  const visibleDrivers = filteredDrivers.filter(d => parsePostgisPoint({ latitude: d.lat, longitude: d.lng }));
  const visibleRidePoints = filteredRides.flatMap(ride => {
    const point = parsePostgisPoint(ride.pickup_location);
    return point ? [{ ride, point }] : [];
  });
  const visiblePoints = [
    ...(showDrivers ? visibleDrivers.map(d => ({ latitude: d.lat, longitude: d.lng })) : []),
    ...(showRides ? visibleRidePoints.map(row => row.point) : []),
  ];
  // `loading` and `fleetSettled` each change once, when that layer's first read
  // settles: the initial framing covers whichever layer answers last, and the
  // 30 s polls after that keep the key (and any manual pan) unchanged.
  const fitKey = `${showDrivers}:${showRides}:${driverFilter}:${rideFilter}:${fitAttempt}:${loading}:${fleetSettled}`;
  // A ride count is known only once the first read ended and every status it covers was read.
  const someRidesFailed = failedStatuses.size > 0;
  const failedStatusNames = ACTIVE_STATUSES.filter((s) => failedStatuses.has(s)).map((s) => statusLabels[s] ?? s).join(', ');
  const filterFailed = rideFilter !== 'all' && failedStatuses.has(rideFilter);
  const shownRidesCountKnown = rideFilter === 'all' ? !someRidesFailed : !filterFailed;
  const chipCount = (s: string) => (failedStatuses.has(s) ? '—' : String(rideStatusCounts[s] ?? 0));
  const chipAriaCount = (s: string) =>
    (failedStatuses.has(s) ? t('live_map.count_unavailable') : String(rideStatusCounts[s] ?? 0));
  const driverStateCounts = useMemo(() => {
    const c: Record<DriverState, number> = { idle: 0, en_route: 0, in_progress: 0, on_break: 0, no_signal: 0 };
    for (const d of drivers) c[getDriverState(d)]++;
    return c;
  }, [drivers]);
  // Online means with a signal, as on the home (00737); the others have their own chip.
  const onlineCount = drivers.length - driverStateCounts.no_signal;
  const driverStateLabels: Record<DriverState, string> = {
    idle: t('live_map.driver_idle', { defaultValue: 'Disponible' }),
    en_route: t('live_map.driver_en_route', { defaultValue: 'En camino' }),
    in_progress: t('live_map.driver_in_progress', { defaultValue: 'En viaje' }),
    on_break: t('live_map.driver_on_break', { defaultValue: 'En pausa' }),
    no_signal: t('live_map.driver_no_signal', { defaultValue: 'Sin señal' }),
  };
  const vehicleTypeLabels: Record<VehicleType, string> = {
    triciclo: t('drivers.type_triciclo', { defaultValue: 'Triciclo' }),
    moto: t('drivers.type_moto', { defaultValue: 'Moto' }),
    auto: t('drivers.type_auto', { defaultValue: 'Auto' }),
    confort: t('drivers.type_confort', { defaultValue: 'Confort' }),
    bicicleta: t('drivers.type_bicicleta'),
  };

  // Shared popup for both driver marker kinds (vehicle badge / fallback dot).
  const renderDriverPopup = (d: OnlineFleetDriver, state: DriverState, color: string) => (
    <PopupDynamic>
      <div style={{ fontSize: '0.85rem', minWidth: 200 }}>
        <strong style={{ fontSize: '0.95rem' }}>{d.full_name}</strong>
        <div style={{ color: '#666', fontSize: '0.8rem', marginTop: 2 }}>{d.phone}</div>
        <hr style={{ margin: '8px 0', border: 0, borderTop: '1px solid #eee' }} />
        <div>
          <span
            style={{
              display: 'inline-block',
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: color,
              marginRight: 6,
            }}
          />
          <strong>{driverStateLabels[state]}</strong>
        </div>
        {d.vehicle_type && (
          <div style={{ marginTop: 6, color: '#444' }}>
            {vehicleTypeLabels[d.vehicle_type]}
            {d.vehicle_plate ? ` · ${d.vehicle_plate}` : ''}
          </div>
        )}
        {d.cargo_only && <div style={{ marginTop: 4, fontWeight: 600, color: '#0369a1' }}>{t('drivers.cargo_only')}</div>}
        {d.current_ride_id && (
          <div style={{ marginTop: 6 }}>
            Ride: <code style={{ fontSize: '0.75rem' }}>{d.current_ride_id.slice(0, 8)}…</code>
            <br />
            <a href={`/rides/${d.current_ride_id}`} style={{ color: 'var(--primary, #FF4D00)', fontSize: '0.8rem' }}>
              Ver viaje →
            </a>
          </div>
        )}
        <div style={{ marginTop: 6, fontSize: '0.75rem', color: '#888' }}>
          {t('live_map.last_signal', { defaultValue: 'Última señal' })} {formatRelative(d.last_heartbeat_at)}
        </div>
        <div style={{ marginTop: 6 }}>
          <a href={`/drivers/${d.driver_id}`} style={{ color: 'var(--primary, #FF4D00)', fontSize: '0.8rem' }}>
            Perfil conductor →
          </a>
        </div>
      </div>
    </PopupDynamic>
  );

  return (
    <div className="flex h-[calc(100dvh-9.5rem)] flex-col md:h-[calc(100vh-80px)]">
      {/* Header: title + layer toggles + per-layer filter chips */}
      <div className="px-4 py-3 border-b border-line space-y-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h1 className="text-xl font-bold">
            {t('live_map.title', { defaultValue: 'Mapa en vivo' })}
          </h1>
          <div className="flex items-center gap-2 flex-wrap">
            {/* Drivers layer toggle — solid dot icon doubles as legend. Off, only the dot fades:
                the words stay readable. */}
            <button
              onClick={() => setShowDrivers((v) => !v)}
              aria-pressed={showDrivers}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                showDrivers ? 'border-line bg-surface-sunken' : 'border-line text-ink-subtle'
              }`}
            >
              <span className={`w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white shadow-sm ${showDrivers ? '' : 'opacity-50'}`} />
              {t('live_map.layer_online', { defaultValue: 'Conductores en línea' })}{fleetKnown ? ` (${onlineCount})` : ''}
            </button>
            {/* Rides layer toggle — hollow ring icon doubles as legend */}
            <button
              onClick={() => setShowRides((v) => !v)}
              aria-pressed={showRides}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                showRides ? 'border-line bg-surface-sunken' : 'border-line text-ink-subtle'
              }`}
            >
              <span className={`w-2.5 h-2.5 rounded-full border-2 border-blue-500 bg-transparent ${showRides ? '' : 'opacity-50'}`} />
              {t('live_map.layer_rides', { defaultValue: 'Viajes' })}{!loading && !someRidesFailed ? ` (${rides.length})` : ''}
            </button>
          </div>
        </div>

        {/* Per-layer status filter chips */}
        {(showDrivers || showRides) && (
          <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:overflow-visible md:px-0 md:pb-0">
            {showDrivers && DRIVER_STATES.map((s) => (
              <button
                key={`d-${s}`}
                onClick={() => setDriverFilter(driverFilter === s ? 'all' : s)}
                aria-pressed={driverFilter === s}
                aria-label={fleetKnown ? `${driverStateLabels[s]}: ${driverStateCounts[s]}` : driverStateLabels[s]}
                className={`${chipClass} ${driverFilter === s ? CHIP_ON : CHIP_OFF}`}
              >
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: STATE_COLORS[s] }} />
                {fleetKnown ? `${driverStateLabels[s]}: ${driverStateCounts[s]}` : driverStateLabels[s]}
              </button>
            ))}
            {showRides && ACTIVE_STATUSES.map((s) => (
              <button
                key={`r-${s}`}
                onClick={() => setRideFilter(rideFilter === s ? 'all' : s)}
                aria-pressed={rideFilter === s}
                aria-label={loading ? statusLabels[s] : `${statusLabels[s]}: ${chipAriaCount(s)}`}
                className={`${chipClass} ${rideFilter === s ? CHIP_ON : CHIP_OFF}`}
              >
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full border-2" style={{ borderColor: STATUS_COLORS[s] }} />
                {loading ? statusLabels[s] : `${statusLabels[s]}: ${chipCount(s)}`}
              </button>
            ))}
          </div>
        )}

        {showDrivers && fleetUnavailable && (
          <p className="text-xs text-amber-800 dark:text-amber-600">
            {t('live_map.drivers_layer_unavailable', { defaultValue: 'Capa de conductores no disponible' })}
          </p>
        )}
      </div>

      {/* Map. The floor keeps it readable on a small phone, where the header above
          and the panel below left it 33 px tall at 320 × 640: the page scrolls. */}
      <div className="relative min-h-64 flex-1">
        {typeof window !== 'undefined' && (
          <link
            rel="stylesheet"
            href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
          />
        )}
        {loading ? (
          <div aria-hidden="true" className="h-full w-full animate-pulse bg-line-strong/40" />
        ) : (
          <>
          <button type="button" onClick={() => setFitAttempt(value => value + 1)} className="absolute right-3 top-3 z-[1000] rounded border border-line bg-surface-elevated px-3 py-2 text-sm text-ink">{t('records.fit_points')}</button>
          <MapContainer
            center={INITIAL_CENTER}
            zoom={INITIAL_ZOOM}
            scrollWheelZoom
            style={{ height: '100%', width: '100%' }}
          >
            <PanelTilesDynamic />
            <MapFitBoundsDynamic points={visiblePoints} fitKey={fitKey} />
            <MapZoomWatcherDynamic onZoomChange={handleZoomChange} />

            {/* Drivers — vehicle badge (ring = state color), or a plain
                solid dot when the vehicle type is unknown (no active
                vehicle row / enrichment failed). Both scale with zoom. */}
            {showDrivers && visibleDrivers.map((d) => {
              const state = getDriverState(d);
              const color = STATE_COLORS[state];
              return d.vehicle_type ? (
                <DriverVehicleMarkerDynamic
                  key={`driver-${d.driver_id}`}
                  lat={d.lat}
                  lng={d.lng}
                  vehicleType={d.vehicle_type}
                  color={color}
                  heading={d.current_heading}
                  size={markerSize}
                >
                  {renderDriverPopup(d, state, color)}
                </DriverVehicleMarkerDynamic>
              ) : (
                <CircleMarkerDynamic
                  key={`driver-${d.driver_id}`}
                  center={[d.lat, d.lng]}
                  radius={markerSize.badge / 2}
                  pathOptions={{ color: '#fff', weight: markerSize.border - 1, fillColor: color, fillOpacity: 0.95 }}
                >
                  {renderDriverPopup(d, state, color)}
                </CircleMarkerDynamic>
              );
            })}

            {/* Rides — hollow rings */}
            {showRides && visibleRidePoints.map(({ ride, point: pickup }) => {
              const color = STATUS_COLORS[ride.status] ?? '#999';
              return (
                <CircleMarkerDynamic
                  key={`ride-${ride.id}`}
                  center={[pickup.latitude, pickup.longitude]}
                  radius={7}
                  pathOptions={{ fillColor: color, color, weight: 3, fillOpacity: 0.15 }}
                >
                  <PopupDynamic>
                    <div className="text-xs">
                      <p className="font-bold">{statusLabels[ride.status] ?? otherLabel(t)}</p>
                      <p className="text-ink-muted mt-1">{ride.pickup_address ?? 'Pickup'}</p>
                      <p className="text-ink-muted">{ride.dropoff_address ?? 'Dropoff'}</p>
                      <p className="text-ink-subtle mt-1">{labelFor(t, SERVICE_TYPE_LABEL, ride.service_type)}</p>
                    </div>
                  </PopupDynamic>
                </CircleMarkerDynamic>
              );
            })}
          </MapContainer>
          </>
        )}
      </div>

      {/* Bottom panel — rides table (when rides layer on) / driver count */}
      <div data-testid="live-rides-panel" className="h-40 shrink-0 border-t border-line overflow-y-auto bg-surface-elevated md:h-48">
        {loading ? (
          // TG-155: the first read is out; no count and no "no rides" until it answers.
          <div role="status" aria-label={t('panel_settings.loading')} className="space-y-2.5 px-4 py-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-3 animate-pulse rounded bg-line-strong" style={{ width: `${80 - i * 15}%` }} />
            ))}
          </div>
        ) : (
        <>
        <div className="px-4 py-2">
          <p className="text-xs font-semibold text-ink-muted">
            {showRides
              ? `${t('live_map.active_rides', { defaultValue: 'Viajes activos' })}: ${shownRidesCountKnown ? filteredRides.length : '—'}`
              : `${t('live_map.layer_drivers', { defaultValue: 'Conductores' })}: ${fleetKnown ? filteredDrivers.length : '—'}`}
          </p>
        </div>
        {showRides && someRidesFailed && !filterFailed && (
          <p role="status" className="px-4 py-1 text-xs text-amber-800 dark:text-amber-600">
            {t('live_map.rides_some_unavailable', { statuses: failedStatusNames })}
          </p>
        )}
        {showRides ? (
          filterFailed ? (
            <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm text-ink-subtle">
              <p role="status">{t('live_map.rides_status_unavailable', { status: statusLabels[rideFilter] ?? otherLabel(t) })}</p>
              <button
                type="button"
                onClick={() => setRideFilter('all')}
                className="font-medium text-primary-700 hover:underline dark:text-primary-400"
              >
                {t('live_map.show_all_rides')}
              </button>
            </div>
          ) : rides.length === 0 ? (
            someRidesFailed ? null : (
            <p className="px-4 py-2 text-sm text-ink-subtle">
              {t('live_map.no_active_rides')}
            </p>
            )
          ) : filteredRides.length === 0 ? (
            <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm text-ink-subtle">
              <p>{t('live_map.no_rides_for_filter', { status: statusLabels[rideFilter] ?? otherLabel(t) })}</p>
              <button
                type="button"
                onClick={() => setRideFilter('all')}
                className="font-medium text-primary-700 hover:underline dark:text-primary-400"
              >
                {t('live_map.show_all_rides')}
              </button>
            </div>
          ) : (
            <>
            <ul data-testid="live-rides-cards" className="divide-y divide-line md:hidden">
              {filteredRides.map((ride) => (
                <li key={ride.id} className="space-y-1 px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge domain="ride" status={ride.status} />
                    <span className="text-xs tabular-nums text-ink-muted">
                      {ride.estimated_fare_cup ? `${ride.estimated_fare_cup.toLocaleString('es-CU')} CUP` : '—'}
                    </span>
                  </div>
                  <p className="break-words text-xs text-ink-muted">
                    {ride.pickup_address ?? '?'} → {ride.dropoff_address ?? '?'}
                  </p>
                </li>
              ))}
            </ul>
            <table data-testid="live-rides-table" className="hidden w-full text-xs md:table">
              <thead>
                <tr className="border-b border-line">
                  <th className="text-left px-4 py-2 font-semibold text-ink-muted">{t('rides.col_status')}</th>
                  <th className="text-left px-4 py-2 font-semibold text-ink-muted">{t('rides.col_route')}</th>
                  <th className="text-left px-4 py-2 font-semibold text-ink-muted">{t('rides.col_fare')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredRides.map((ride) => (
                  <tr key={ride.id} className="border-b border-line hover:bg-surface-sunken/60">
                    <td className="px-4 py-2">
                      <StatusBadge domain="ride" status={ride.status} />
                    </td>
                    <td className="px-4 py-2 text-ink-muted max-w-xs truncate">
                      {ride.pickup_address ?? '?'} → {ride.dropoff_address ?? '?'}
                    </td>
                    <td className="px-4 py-2 text-ink-muted">
                      {ride.estimated_fare_cup ? `${ride.estimated_fare_cup.toLocaleString('es-CU')} CUP` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </>
          )
        ) : (
          <p className="px-4 py-2 text-sm text-ink-subtle">
            {t('live_map.rides_layer_hidden', { defaultValue: 'Capa de viajes oculta' })}
          </p>
        )}
        </>
        )}
      </div>
    </div>
  );
}
