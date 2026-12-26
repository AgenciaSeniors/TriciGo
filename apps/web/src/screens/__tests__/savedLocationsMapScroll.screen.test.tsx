// ============================================================
// Saved places on a phone: the form is under the list and the map is at the top
// of the page. Choosing on the map goes up to it, and the point brings the page
// back to its address in the form.
//
// jsdom has no layout: this checks where the page asks to go and what has the
// focus. The header that must not cover it is the scroll-padding of the site
// (coveredEdges.test.tsx).
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, flush, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const geocode = vi.hoisted(() => ({ gates: [] as Array<(address: string) => void> }));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', async () => {
  const { default: SavedLocationsMap } = await import('@/app/profile/saved-locations/SavedLocationsMap');
  return { default: () => SavedLocationsMap };
});
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);
vi.mock('@tricigo/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/utils')>()),
  // The address of a point comes when the test says so.
  reverseGeocode: () => new Promise<string>((resolve) => { geocode.gates.push(resolve); }),
}));

import SavedLocationsPage from '@/app/profile/saved-locations/page';
import { finishStyle, markersOf, onMap, placeOf, resetMapbox, theMap } from './support/fakeMapbox';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };
const POINT = { lat: 23.145, lng: -82.4 };
const ADDRESS = 'Calle 23 e/ L y M, Vedado';

const common = (key: string, values?: Record<string, unknown>) => tr(key, { ns: 'common', ...values });
const web = (key: string) => tr(key, { ns: 'web' });
const canvas = () => theMap().getCanvas();
const nameField = () => document.getElementById('saved-location-name') as HTMLInputElement;
const status = () => document.querySelector('p[role="status"]')?.textContent ?? null;

/** Every place the page asked to go to, and how. */
let trips: { to: Element; how: unknown }[] = [];
const lastTrip = () => trips.at(-1)!;
/** The lists of places that were sent to be saved. */
let saves: unknown[] = [];
/** What the server waits for before it answers a save. */
let holdSave: Promise<void> | null = null;
let saveFails = false;

beforeEach(async () => {
  localStorage.clear();
  resetMapbox();
  geocode.gates.length = 0;
  trips = [];
  saves = [];
  holdSave = null;
  saveFails = false;
  Element.prototype.scrollIntoView = function scrollIntoView(how) { trips.push({ to: this, how }); };
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/customer_profiles', async (req) => {
    if (req.method === 'PATCH') {
      saves.push((req.body as { saved_locations: unknown[] }).saved_locations);
      await holdSave;
      if (saveFails) return json({ message: 'no' }, { status: 500 });
    }
    return restRowsResponse(req, [{
      id: 'cp1',
      user_id: RIDER.id,
      saved_locations: [{ label: 'Museo', address: 'Obispo 55', latitude: 23.1352, longitude: -82.3597, kind: 'other', details: null }],
    }]);
  });
  await backend.signIn(RIDER);
});
afterEach(() => {
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

async function openForm() {
  await renderScreen(SavedLocationsPage);
  await waitFor(() => expect(screenText()).toContain('Museo'), 8000);
  await press(getButton(common('web.add_location')));
  await flush();
}
/** The way there in most of the tests: the map had time to load while the form was filled in. */
async function chooseOnMap() {
  await openForm();
  await finishStyle();
  trips = [];
  await press(getButton(common('web.pick_from_map')));
}
/** The same, over the place that was saved: Save works from the start. */
async function editMuseo() {
  await openForm();
  await press(getButton(common('web.edit_location_named', { name: 'Museo' })));
  await finishStyle();
  await press(getButton(common('web.pick_from_map')));
}
const key = (el: Element, init: KeyboardEventInit) => act(async () => {
  el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
});
const answer = async (address = ADDRESS) => {
  await act(async () => { geocode.gates.at(-1)!(address); });
  await flush();
};

describe('choosing a saved place on the map', { timeout: 30_000 }, () => {
  it('goes up to the map and its notice, and the keyboard goes with it', async () => {
    await chooseOnMap();
    expect(trips).toHaveLength(1);
    expect(lastTrip().to.contains(canvas())).toBe(true);
    expect(lastTrip().to.textContent).toContain(common('web.tap_map_to_select'));
    // Not the list nor the form under it.
    expect(lastTrip().to.textContent).not.toContain('Obispo 55');
    expect(document.activeElement).toBe(canvas());
    expect(status()).toContain(web('map.pick_with_keys'));
  });

  it('with a map that is still loading, the focus gets there with it', async () => {
    await openForm();
    trips = [];
    await press(getButton(common('web.pick_from_map')));
    expect(lastTrip().to.contains(theMap().container)).toBe(true);
    expect(document.activeElement).not.toBe(canvas());
    await finishStyle();
    expect(document.activeElement).toBe(canvas());
  });

  it('a map that arrives late does not take the focus from the field being filled in', async () => {
    await openForm();
    await press(getButton(common('web.pick_from_map')));
    await act(async () => nameField().focus());
    await finishStyle();
    expect(document.activeElement).toBe(nameField());
  });

  it('the point brings the page back to its address in the form', async () => {
    await chooseOnMap();
    trips = [];
    await onMap('click', { lngLat: POINT });
    // Until the address is there, the map says so: there is nothing to see in the form yet.
    expect(status()).toBe(web('track.stop_picker_resolving'));
    expect(trips).toEqual([]);

    await answer();
    const line = document.activeElement!;
    expect(line.textContent).toBe(ADDRESS);
    expect(trips.map((trip) => trip.to)).toEqual([line]);
    // The choice is made: the button offers the map again, and the pin says where it was.
    expect(getButton(common('web.pick_from_map')).getAttribute('aria-pressed')).toBe('false');
    expect(status()).toBeNull();
    expect(markersOf('map-dropoff').map(placeOf)).toEqual([[POINT.lng, POINT.lat]]);
  });

  it('with the keyboard, Enter takes the middle of the map and the focus goes to its address', async () => {
    await chooseOnMap();
    await key(document.activeElement!, { key: 'Enter' });
    expect(geocode.gates).toHaveLength(1);
    const { lat, lng } = theMap().getCenter();
    expect(markersOf('map-dropoff').map(placeOf)).toEqual([[lng, lat]]);
    await answer();
    expect(document.activeElement!.textContent).toBe(ADDRESS);
  });

  it('the Enter that pressed the button, held down, does not choose a point', async () => {
    await chooseOnMap();
    await key(document.activeElement!, { key: 'Enter', repeat: true });
    expect(geocode.gates).toHaveLength(0);
  });

  it('an address that arrives while another field is being filled in moves nothing', async () => {
    await chooseOnMap();
    await onMap('click', { lngLat: POINT });
    trips = [];
    await act(async () => nameField().focus());
    await answer();
    expect(screenText()).toContain(ADDRESS);
    expect(document.activeElement).toBe(nameField());
    expect(trips).toEqual([]);
  });

  // Between the answer and the page drawn with it there is time for a tap on another field.
  it('nor when the field is taken just after the address arrives, before the page is drawn', async () => {
    await chooseOnMap();
    await onMap('click', { lngLat: POINT });
    trips = [];
    await act(async () => {
      geocode.gates.at(-1)!(ADDRESS);
      // The answer has gone through the page, and React has not drawn it yet.
      for (let turn = 0; turn < 10; turn++) await Promise.resolve();
      expect(screenText()).not.toContain(ADDRESS);
      nameField().focus();
    });
    await flush();
    expect(screenText()).toContain(ADDRESS);
    expect(document.activeElement).toBe(nameField());
    expect(trips).toEqual([]);
  });

  // The text was typed already: nothing else on the page changes when it is typed again.
  it('typing the address again ends the wait for the one of the point', async () => {
    await openForm();
    await finishStyle();
    const address = getField(common('web.address')) as HTMLInputElement;
    await typeInto(address, 'Calle 2');
    await press(getButton(common('web.pick_from_map')));
    await onMap('click', { lngLat: POINT });
    expect(status()).toBe(web('track.stop_picker_resolving'));
    await typeInto(address, 'Calle 23');
    expect(status()).toContain(common('web.tap_map_to_select'));
    // The form no longer has that point: its pin goes too.
    expect(markersOf('map-dropoff')).toEqual([]);
    await answer();
    expect(address.value).toBe('Calle 23');
    expect(markersOf('map-dropoff')).toEqual([]);
  });

  // The pin is already at the new point and the form still has the old one: that is what was saved.
  it('Save waits for the address of the point', async () => {
    await editMuseo();
    expect(isDisabled(getButton(common('save')))).toBe(false);
    await onMap('click', { lngLat: POINT });
    const save = getButton(common('save'));
    expect(isDisabled(save)).toBe(true);
    expect(document.getElementById(save.getAttribute('aria-describedby')!)!.textContent).toBe(web('track.stop_picker_resolving'));
    await press(save);
    await answer();
    expect(isDisabled(getButton(common('save')))).toBe(false);
    await press(getButton(common('save')));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]).toEqual([expect.objectContaining({ label: 'Museo', address: ADDRESS, latitude: POINT.lat, longitude: POINT.lng })]);
  });

  it('leaving the map without waiting gives Save back', async () => {
    await editMuseo();
    await onMap('click', { lngLat: POINT });
    await press(getButton(common('web.selecting_on_map')));
    expect(isDisabled(getButton(common('save')))).toBe(false);
  });

  it('can be chosen again, and leaving without a new point keeps the one there was', async () => {
    await chooseOnMap();
    await onMap('click', { lngLat: POINT });
    await answer();
    trips = [];
    await press(getButton(common('web.pick_from_map')));
    expect(lastTrip().to.contains(canvas())).toBe(true);
    expect(document.activeElement).toBe(canvas());

    trips = [];
    await press(getButton(common('web.selecting_on_map')));
    expect(trips).toEqual([]);
    expect(screenText()).toContain(ADDRESS);
    expect(markersOf('map-dropoff').map(placeOf)).toEqual([[POINT.lng, POINT.lat]]);
  });

  it('leaving after a second tap, before its address, brings back the pin of the point the form has', async () => {
    await chooseOnMap();
    await onMap('click', { lngLat: POINT });
    await answer();
    await press(getButton(common('web.pick_from_map')));
    await onMap('click', { lngLat: { lat: 23.11, lng: -82.35 } });
    expect(markersOf('map-dropoff').map(placeOf)).toEqual([[-82.35, 23.11]]);
    await press(getButton(common('web.selecting_on_map')));
    expect(screenText()).toContain(ADDRESS);
    expect(markersOf('map-dropoff').map(placeOf)).toEqual([[POINT.lng, POINT.lat]]);
  });

  // An answer cut half way has no limit of its own (geo.ts), and Save would wait for ever.
  it('an address that never arrives leaves the point without it', async () => {
    await editMuseo();
    vi.useFakeTimers();
    try {
      await onMap('click', { lngLat: POINT });
      await advance(10_000);
      expect(isDisabled(getButton(common('save')))).toBe(true);
      await advance(10_000);
      expect(status()).toBeNull();
      expect(isDisabled(getButton(common('save')))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
    await press(getButton(common('save')));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]).toEqual([expect.objectContaining({ latitude: POINT.lat, longitude: POINT.lng })]);
  });

  // The form showed the new point, and what was saved, and said to be saved, was the one of before.
  it('a tap while the place is being saved is not taken', async () => {
    await editMuseo();
    let finish: (() => void) | undefined;
    holdSave = new Promise((resolve) => { finish = resolve; });
    await press(getButton(common('save')));
    await waitFor(() => expect(saves).toHaveLength(1));
    await onMap('click', { lngLat: POINT });
    expect(geocode.gates).toHaveLength(0);
    expect(markersOf('map-dropoff')).toEqual([]);
    await act(async () => { finish!(); });
  });

  it('the map is not offered while the place is being saved, and it is again when that fails', async () => {
    await editMuseo();
    let finish: (() => void) | undefined;
    holdSave = new Promise((resolve) => { finish = resolve; });
    saveFails = true;
    await press(getButton(common('save')));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(status()).toBeNull();
    const button = getButton(common('web.pick_from_map'));
    expect(isDisabled(button)).toBe(true);
    trips = [];
    await press(button);
    expect(status()).toBeNull();
    expect(trips).toEqual([]);

    await act(async () => { finish!(); });
    await waitFor(() => expect(screenText()).toContain(common('web.save_location_error')));
    await press(getButton(common('web.pick_from_map')));
    await onMap('click', { lngLat: POINT });
    await answer();
    expect(screenText()).toContain(ADDRESS);
  });

  it('the pin goes with its point: a cancel leaves none on the map', async () => {
    await chooseOnMap();
    await onMap('click', { lngLat: POINT });
    await answer();
    await press(getButton(common('cancel')));
    expect(markersOf('map-dropoff')).toEqual([]);
  });

  // `behavior: 'smooth'` is animated for everybody. Without it the page follows globals.css, which
  // animates only for whoever did not ask for less motion.
  it('never asks for the animation on its own', async () => {
    await chooseOnMap();
    await onMap('click', { lngLat: POINT });
    await answer();
    await press(getButton(common('cancel')));
    await press(getButton(common('web.edit_location_named', { name: 'Museo' })));
    expect(trips.length).toBeGreaterThanOrEqual(3);
    for (const { how } of trips) expect(how).not.toHaveProperty('behavior');
  });
});
