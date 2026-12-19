// ============================================================
// TG-126 review round 2 (B11): an answer of the map that comes after a newer
// choice never replaces it. The real SavedLocationsMap with a simulated
// Mapbox; the reverse geocode of a map click is held by the test.
// ============================================================

import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const gl = vi.hoisted(() => ({ listeners: new Map<string, Array<(e?: unknown) => void>>() }));
const geocode = vi.hoisted(() => ({ gates: [] as Array<{ lat: number; release: (address: string) => void }> }));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', async () => {
  const { default: SavedLocationsMap } = await import('@/app/profile/saved-locations/SavedLocationsMap');
  return { default: () => SavedLocationsMap };
});
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('mapbox-gl', () => {
  class FakeMap {
    private canvas = document.createElement('canvas');
    getCanvas() { return this.canvas; }
    addControl() {}
    on(event: string, handler: (e?: unknown) => void) { gl.listeners.set(event, [...(gl.listeners.get(event) ?? []), handler]); }
    off(event: string, handler?: unknown) { gl.listeners.set(event, (gl.listeners.get(event) ?? []).filter((h) => h !== handler)); }
    remove() {}
    flyTo() {}
    fitBounds() {}
    getStyle() { return { layers: [], sources: {} }; }
    setStyle() {}
    getSource() { return undefined; }
    getLayer() { return undefined; }
  }
  class Popup { setHTML() { return this; } addTo() { return this; } remove() {} }
  class Marker {
    setLngLat() { return this; }
    setPopup() { return this; }
    addTo() { return this; }
    remove() {}
  }
  class NavigationControl {}
  class AttributionControl { constructor(public options: unknown) {} }
  class LngLatBounds { extend() { return this; } }
  return { default: { supported: () => true, accessToken: '', Map: FakeMap, Popup, Marker, NavigationControl, AttributionControl, LngLatBounds } };
});
vi.mock('@tricigo/utils', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tricigo/utils')>();
  return {
    ...real,
    // The map click's reverse geocode answers when the test says so.
    reverseGeocode: (lat: number) => new Promise<string>((resolve) => { geocode.gates.push({ lat, release: resolve }); }),
  };
});

import SavedLocationsPage from '@/app/profile/saved-locations/page';
import { clearPoiCaches } from '@tricigo/utils';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };
const A = { place_name: 'Capitolio Nacional', address: 'La Habana Vieja, La Habana', latitude: 23.1352, longitude: -82.3597 };
const A_FULL = 'Capitolio Nacional, Prado e/ Dragones y San José, La Habana Vieja, La Habana';
const OLD_CLICK = { lat: 23.145, lng: -82.4 };
let backend: FakeSupabase;
let saved: unknown[] = [];

beforeEach(async () => {
  clearPoiCaches();
  localStorage.clear();
  gl.listeners.clear();
  geocode.gates.length = 0;
  saved = [{ label: 'Museo', address: A_FULL, latitude: A.latitude, longitude: A.longitude, kind: 'other', details: null }];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', (req) => {
    const body = req.body as { p_lat: number };
    return json(body.p_lat.toFixed(4) === A.latitude.toFixed(4)
      ? [{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'La Habana Vieja' }]
      : []);
  });
  backend.onPath('/rest/v1/customer_profiles', (req) => {
    if (req.method === 'PATCH') saved = (req.body as { saved_locations: unknown[] }).saved_locations;
    return restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id, saved_locations: saved }]);
  });
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [{ ...A, matchedCategory: 'tourism', source: 'google' }] }));
  await backend.signIn(RIDER);
});

const patches = () => backend.requests.filter((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/customer_profiles'));
const addressField = () => getField(tr('web.address', { ns: 'common' })) as HTMLInputElement;

async function editMuseo() {
  await renderScreen(SavedLocationsPage);
  await waitFor(() => expect(screenText()).toContain('Museo'), 8000);
  const edit = [...document.querySelectorAll('button')].find((b) => b.querySelector('svg') && b.parentElement?.textContent?.includes('Museo'));
  await press(edit as HTMLElement);
  await flush();
}
async function clickMapOldPoint() {
  await press(getButton(tr('web.pick_from_map', { ns: 'common' })));
  await act(async () => {
    for (const h of gl.listeners.get('click') ?? []) h({ lngLat: { lat: OLD_CLICK.lat, lng: OLD_CLICK.lng } });
  });
  await waitFor(() => expect(geocode.gates).toHaveLength(1), 8000);
}
async function answerOldClick() {
  await act(async () => { geocode.gates[0]!.release('Calle Vieja, Vedado'); });
  await new Promise((r) => setTimeout(r, 300));
  await flush();
}

describe('review round 2: B11 a late map answer never replaces a newer choice', { timeout: 30_000 }, () => {
  it('map click, then Capitolio from the search, then the old answer: the PATCH keeps Capitolio and Museo', async () => {
    await editMuseo();
    await clickMapOldPoint();
    await typeInto(addressField(), 'Capitolio');
    await press(await waitFor(() => getByText('Capitolio Nacional'), 8000));
    await waitFor(() => expect(addressField().value).toContain('Prado'), 8000);
    await answerOldClick();
    expect(addressField().value).not.toContain('Calle Vieja');
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(patches()).toHaveLength(1), 8000);
    expect(saved).toEqual([expect.objectContaining({ label: 'Museo', address: A_FULL, latitude: A.latitude, longitude: A.longitude })]);
  });

  it('map click, then the address edited by hand: the old answer does not write', async () => {
    await editMuseo();
    await clickMapOldPoint();
    await typeInto(addressField(), 'Teatro');
    await answerOldClick();
    expect(addressField().value).toBe('Teatro');
    await press(getButton(tr('save', { ns: 'common' })));
    await new Promise((r) => setTimeout(r, 300));
    expect(patches()).toHaveLength(0);
  });

  it('map click, then leaving the map mode: the old answer does not write', async () => {
    await editMuseo();
    await clickMapOldPoint();
    await press(getButton(tr('web.selecting_on_map', { ns: 'common' })));
    await answerOldClick();
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(patches()).toHaveLength(1), 8000);
    expect(saved).toEqual([expect.objectContaining({ label: 'Museo', address: A_FULL, latitude: A.latitude, longitude: A.longitude })]);
  });

  it('map click, then cancel: the old answer does not write into the next form', async () => {
    await editMuseo();
    await clickMapOldPoint();
    await press(getButton(tr('cancel', { ns: 'common' })));
    await answerOldClick();
    await press(getButton(tr('web.add_location', { ns: 'common' })));
    await flush();
    expect(addressField().value).not.toContain('Calle Vieja');
  });

  it('a map click answered in time is the pick', async () => {
    await editMuseo();
    await clickMapOldPoint();
    await answerOldClick();
    await waitFor(() => expect(addressField().value).toContain('Calle Vieja'), 8000);
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(patches()).toHaveLength(1), 8000);
    expect(saved).toEqual([expect.objectContaining({ label: 'Museo', address: 'Calle Vieja, Vedado', latitude: OLD_CLICK.lat, longitude: OLD_CLICK.lng })]);
  });
});
