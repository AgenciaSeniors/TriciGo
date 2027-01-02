'use client';

// ============================================================
// Map picker for /admin/partners.
//
// Stack: react-leaflet, matching /live-map. NOT mapbox-gl: every map of the
// panel is a Leaflet map over the same tiles (maps/PanelTiles.tsx).
//
// This module imports react-leaflet (→ leaflet → `window`) at the top level,
// so it MUST be loaded from the page via dynamic(..., { ssr: false }).
// Same contract as live-map/DriverVehicleMarker.tsx.
//
// Leaflet's stylesheet comes from the same unpkg <link> live-map uses rather
// than `import 'leaflet/dist/leaflet.css'`: leaflet is not a declared
// dependency of @tricigo/admin (it resolves out of the workspace root, where
// apps/web declares it), so a bare CSS specifier would be a phantom import
// that only fails at `next build`. React hoists the <link> into <head> and
// dedupes it against live-map's identical URL.
// ============================================================

import { useEffect, useRef } from 'react';
import { MapContainer, CircleMarker, Circle, useMapEvents, useMap } from 'react-leaflet';
import { CUBA_BOUNDS } from '@tricigo/utils';
import PanelTiles from '@/components/maps/PanelTiles';

interface Props {
  /** Null until the admin says where the business is (TG-33). */
  latitude: number | null;
  longitude: number | null;
  radiusM: number;
  onChange: (lat: number, lng: number) => void;
  /** Bump to recentre the map on the current coordinates. The parent raises it
   *  ONLY when the pin arrives from the address search — never on a map click,
   *  which is what `center` being mount-only already protects. */
  recenterKey?: number;
}

function ClickCapture({ onChange }: { onChange: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onChange(e.latlng.lat, e.latlng.lng) });
  return null;
}

/**
 * Recentre on demand. Without this, searching an address in another
 * municipality moves the pin off-screen: `center` below is read once on mount,
 * so the map would stay where it was and the admin would see an empty street
 * with no marker — and no reason to suspect the search worked.
 */
function Recenter({ point, trigger }: { point: [number, number] | null; trigger?: number }) {
  const map = useMap();
  const seen = useRef(trigger);
  useEffect(() => {
    if (!point || trigger === undefined || trigger === seen.current) return;
    seen.current = trigger;
    map.setView(point, Math.max(map.getZoom(), 16));
  }, [trigger, point, map]);
  return null;
}

/**
 * Click the map to place the business. The shaded circle is the real match
 * radius — an admin who sets 500 m can see it swallowing the whole block
 * before saving, instead of discovering it through spurious coupons.
 */
export default function PartnerPlacePicker({ latitude, longitude, radiusM, onChange, recenterKey }: Props) {
  const point: [number, number] | null = latitude === null || longitude === null ? null : [latitude, longitude];
  return (
    <div className="h-64 overflow-hidden rounded-lg border border-line">
      <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
      {/* Where it opens is read once, on mount. That is deliberate: re-centring on
          every click would fight the admin's panning. The marker below does
          follow the coordinates. */}
      <MapContainer
        // Without a point, the whole island in the size the form has: in a narrow one, a fixed zoom cut its ends (TG-33).
        {...(point ? { center: point, zoom: 16 } : { bounds: CUBA_BOUNDS })}
        scrollWheelZoom
        style={{ height: '100%', width: '100%' }}
      >
        <PanelTiles />
        <ClickCapture onChange={onChange} />
        <Recenter point={point} trigger={recenterKey} />
        {point && (
          <>
            <Circle
              center={point}
              radius={radiusM}
              pathOptions={{ color: '#FF4D00', fillOpacity: 0.12, weight: 1 }}
            />
            <CircleMarker
              center={point}
              radius={7}
              pathOptions={{ color: '#FF4D00', fillColor: '#FF4D00', fillOpacity: 1 }}
            />
          </>
        )}
      </MapContainer>
    </div>
  );
}
