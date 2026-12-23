// BookingMap draws the stops of the trip and forgets the location notice once
// both ends are chosen (TG-131). Mapbox GL needs a real browser: a fake one
// records the markers and the area the map frames.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

const gl = vi.hoisted(() => ({ markers: [] as { text: string; at: number[]; live: boolean }[], bounds: [] as number[][], line: [] as number[][] }));

vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('mapbox-gl', () => {
  const source = { setData: (d: { geometry?: { type: string; coordinates: number[][] } }) => { if (d.geometry?.type === 'LineString') gl.line = d.geometry.coordinates; } };
  class FakeMap {
    addControl() {} addSource() {} addLayer() {} off() {} remove() {} flyTo() {} setPaintProperty() {} addImage() {}
    hasImage() { return true; }
    getLayer() { return undefined; }
    getSource() { return source; }
    getCenter() { return { lat: 23.1, lng: -82.3 }; }
    fitBounds(b: { points: number[][] }) { gl.bounds = b.points; }
    on(event: string, cb: () => void) { if (event === 'load') setTimeout(cb, 0); }
  }
  class Marker {
    entry: { text: string; at: number[]; live: boolean };
    constructor({ element }: { element: HTMLElement }) { this.entry = { text: element.textContent!.trim(), at: [], live: true }; gl.markers.push(this.entry); }
    setLngLat(at: number[]) { this.entry.at = at; return this; }
    addTo() { return this; }
    remove() { this.entry.live = false; }
  }
  class LngLatBounds { points: number[][] = []; extend(p: number[]) { this.points.push(p); } }
  class Control {}
  return { default: { supported: () => true, Map: FakeMap, Marker, LngLatBounds, NavigationControl: Control, AttributionControl: Control, accessToken: '' } };
});
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));

import BookingMap, { type BookingMapProps } from '@/app/book/BookingMap';

const at = (label: string, latitude: number, longitude: number) => ({ label, address: label, latitude, longitude });
const noop = () => undefined;
const PROPS: BookingMapProps = {
  pickup: at('A', 23.13, -82.35), dropoff: at('B', 23.14, -82.38), waypoints: [at('S1', 23.12, -82.38), at('S2', 23.11, -82.4)],
  userLocation: null, onSetPickup: noop, onSetDropoff: noop, onRequestLocation: noop, onConfirmLocation: noop,
  locationLoading: false, locationError: 'denied', selectionStep: 'done', pickupAddress: null, dropoffAddress: null,
  centerAddress: null, centerAddressLoading: false, flyToTarget: null, routeCoords: null, routeLoading: false,
};

beforeEach(() => { gl.markers = []; gl.bounds = []; gl.line = []; });

describe('BookingMap', () => {
  it('numbers the stops, frames them and draws the line through them', async () => {
    await renderScreen(BookingMap, PROPS);
    await waitFor(() => expect(gl.markers.filter((m) => m.live && m.text).map((m) => [m.text, m.at])).toEqual([
      ['1', [-82.38, 23.12]], ['2', [-82.4, 23.11]],
    ]));
    expect(gl.bounds).toContainEqual([-82.4, 23.11]);
    expect(gl.line).toEqual([[-82.35, 23.13], [-82.38, 23.12], [-82.4, 23.11], [-82.38, 23.14]]);
  });

  it('frames the whole route only when it goes far from both ends (TG-89)', async () => {
    const routeCoords: [number, number][] = [[23.13, -82.35], [23.05, -82.3], [23.14, -82.38]];
    const first = await renderScreen(BookingMap, { ...PROPS, routeCoords });
    await waitFor(() => expect(gl.bounds).toContainEqual([-82.4, 23.11]));
    expect(gl.bounds).not.toContainEqual([-82.3, 23.05]);
    await first.unmount();
    await renderScreen(BookingMap, { ...PROPS, routeCoords, routeGoesAround: true });
    await waitFor(() => expect(gl.bounds).toContainEqual([-82.3, 23.05]));
  });

  it('the denied location is said only while there is an end to choose', async () => {
    const denied = tr('book.map_location_denied', { ns: 'web' });
    const first = await renderScreen(BookingMap, { ...PROPS, dropoff: null, selectionStep: 'dropoff' });
    expect(screenText()).toContain(denied);
    await first.unmount();
    await renderScreen(BookingMap, PROPS);
    expect(screenText()).not.toContain(denied);
  });
});
