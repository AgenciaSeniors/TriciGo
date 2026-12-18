'use client';

import { MapContainer, TileLayer, CircleMarker, Popup, Polyline } from 'react-leaflet';
import { MAP_TILE_ATTRIBUTION, MAP_TILE_CLASS, MAP_TILE_URL } from '@/components/maps/mapTiles';
import { useTranslation } from '@tricigo/i18n';
import type { PostgisPoint } from '@tricigo/api';
import MapFitBounds from '@/components/maps/MapFitBounds';

export const LEAFLET_CSS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';

export interface RideMapPoints { pickup: PostgisPoint | null; dropoff: PostgisPoint | null }
export default function RideRecordMapCanvas({ endpoints, segments }: { endpoints: RideMapPoints; segments: PostgisPoint[][] }) {
  const { t } = useTranslation('admin');
  const points = [...Object.values(endpoints).filter((p): p is PostgisPoint => !!p), ...segments.flat()];
  // Leaflet's stylesheet travels with the map, through the same unpkg <link> as
  // /live-map and PartnerPlacePicker (leaflet is not a declared dependency of
  // @tricigo/admin). Without it a ride opened directly, before any other map
  // page, renders static panes and tiles that spill out of the container.
  return <>
    <link rel="stylesheet" href={LEAFLET_CSS_URL} />
    <MapContainer center={[21.5, -79.5]} zoom={7} className="h-80 w-full" scrollWheelZoom={false}>
    <TileLayer attribution={MAP_TILE_ATTRIBUTION} url={MAP_TILE_URL} className={MAP_TILE_CLASS} />
    <MapFitBounds points={points} fitKey={JSON.stringify(points)} />
    {endpoints.pickup && <CircleMarker center={[endpoints.pickup.latitude, endpoints.pickup.longitude]} pathOptions={{ color: '#16a34a' }}><Popup>{t('panel_view.ride_pickup')}</Popup></CircleMarker>}
    {endpoints.dropoff && <CircleMarker center={[endpoints.dropoff.latitude, endpoints.dropoff.longitude]} pathOptions={{ color: '#dc2626' }}><Popup>{t('panel_view.ride_dropoff')}</Popup></CircleMarker>}
    {segments.map((segment, index) => segment.length === 1 ? <CircleMarker key={index} center={[segment[0]!.latitude, segment[0]!.longitude]} radius={4} /> :
      <Polyline key={index} positions={segment.map(p => [p.latitude, p.longitude])} />)}
    </MapContainer>
  </>;
}
