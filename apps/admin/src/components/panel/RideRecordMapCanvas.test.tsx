import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import RideRecordMapCanvas, { LEAFLET_CSS_URL } from './RideRecordMapCanvas';
vi.mock('@/components/maps/PanelTiles', () => ({ default: () => null }));
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children: ReactNode }) => <div data-testid="map">{children}</div>,
  CircleMarker: () => null, Popup: () => null, Polyline: () => null,
  useMap: () => ({ fitBounds: vi.fn(), setView: vi.fn() }),
}));
it('brings the Leaflet stylesheet with the ride map, so a ride opened directly renders contained tiles', async () => {
  await renderScreen(() => <RideRecordMapCanvas endpoints={{ pickup: { latitude: 23, longitude: -82 }, dropoff: null }} segments={[]} />);
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map(l => l.getAttribute('href'));
  expect(links).toContain(LEAFLET_CSS_URL);
  expect(LEAFLET_CSS_URL).toBe('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css');
});
