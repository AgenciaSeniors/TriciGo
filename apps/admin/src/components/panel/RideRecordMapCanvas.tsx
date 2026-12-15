'use client';

import { MapContainer, TileLayer, CircleMarker, Popup, Polyline } from 'react-leaflet';
import { useTranslation } from '@tricigo/i18n';
import type { PostgisPoint } from '@tricigo/api';
import MapFitBounds from '@/components/maps/MapFitBounds';

export interface RideMapPoints { pickup: PostgisPoint | null; dropoff: PostgisPoint | null }
export default function RideRecordMapCanvas({ endpoints, segments }: { endpoints: RideMapPoints; segments: PostgisPoint[][] }) {
  const { t } = useTranslation('admin');
  const points = [...Object.values(endpoints).filter((p): p is PostgisPoint => !!p), ...segments.flat()];
  return <MapContainer center={[21.5, -79.5]} zoom={7} className="h-80 w-full" scrollWheelZoom={false}>
    <TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
    <MapFitBounds points={points} fitKey={JSON.stringify(points)} />
    {endpoints.pickup && <CircleMarker center={[endpoints.pickup.latitude, endpoints.pickup.longitude]} pathOptions={{ color: '#16a34a' }}><Popup>{t('panel_view.ride_pickup')}</Popup></CircleMarker>}
    {endpoints.dropoff && <CircleMarker center={[endpoints.dropoff.latitude, endpoints.dropoff.longitude]} pathOptions={{ color: '#dc2626' }}><Popup>{t('panel_view.ride_dropoff')}</Popup></CircleMarker>}
    {segments.map((segment, index) => segment.length === 1 ? <CircleMarker key={index} center={[segment[0]!.latitude, segment[0]!.longitude]} radius={4} /> :
      <Polyline key={index} positions={segment.map(p => [p.latitude, p.longitude])} />)}
  </MapContainer>;
}
