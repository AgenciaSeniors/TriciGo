// ============================================================
// "Elegir en el mapa" of the saved places takes the person to the map, and the
// point takes them back to the form (TG-17). The map is over the list and the
// form under it: on a phone the button only changed its words, with the map out
// of the screen.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, cleanupScreens, flush, getButton, getField, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const geocode = vi.hoisted(() => ({ gates: [] as Array<(address: string | null) => void> }));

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
  // The address of a point answers when the test says so.
  reverseGeocode: () => new Promise<string | null>((resolve) => { geocode.gates.push(resolve); }),
}));

import SavedLocationsPage from '@/app/profile/saved-locations/page';
import { finishStyle, onMap, resetMapbox, theMap } from './support/fakeMapbox';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };
const MUSEO = { label: 'Museo', address: 'Prado e/ Dragones y San José, La Habana Vieja', latitude: 23.1352, longitude: -82.3597, kind: 'other', details: null };
const POINT = { lat: 23.145, lng: -82.4 };
const common = (key: string, values: Record<string, unknown> = {}) => tr(key, { ns: 'common', ...values });
const web = (key: string) => tr(key, { ns: 'web' });

let backend: FakeSupabase;
let saved: unknown[] = [];
const scroll = vi.fn();
const realScroll = Element.prototype.scrollIntoView;

beforeEach(async () => {
  resetMapbox();
  geocode.gates.length = 0;
  Element.prototype.scrollIntoView = scroll;
  saved = [MUSEO];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/customer_profiles', (req) => {
    if (req.method === 'PATCH') saved = (req.body as { saved_locations: unknown[] }).saved_locations;
    return restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id, saved_locations: saved }]);
  });
  await backend.signIn(RIDER);
});
afterEach(async () => {
  vi.useRealTimers();
  await cleanupScreens();
  Element.prototype.scrollIntoView = realScroll;
});

/** What the page last scrolled to. */
const shown = () => scroll.mock.contexts.at(-1) as HTMLElement | undefined;
const pick = () => getButton(common('web.pick_from_map'));

async function open({ mapReady = true } = {}) {
  await renderScreen(SavedLocationsPage);
  await waitFor(() => expect(screenText()).toContain('Museo'), 8000);
  if (mapReady) await finishStyle();
}
async function edit() {
  await press(getButton(common('web.edit_location_named', { name: 'Museo' })));
  await flush();
  scroll.mockClear();
}
async function pressPick() {
  // A press leaves the focus on the button, as in the browser.
  pick().focus();
  await press(pick());
  await flush();
}
const answer = (address: string | null) => act(async () => { geocode.gates.at(-1)!(address); });
const tapMap = () => onMap('click', { lngLat: POINT });

describe('"Elegir en el mapa" shows the map', { timeout: 30_000 }, () => {
  it('the page goes to the map and its words, and the keys work on it', async () => {
    await open();
    await edit();
    await pressPick();
    expect(shown()?.querySelector('.saved-places-map')).toBeTruthy();
    expect(shown()?.textContent).toContain(common('web.tap_map_to_select'));
    expect(document.activeElement).toBe(theMap().getCanvas());
    // Whoever cannot see the cross hears how to use it.
    const hint = document.getElementById(theMap().getCanvas().getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toContain(web('map.pick_with_keys'));
  });

  it('the page follows the motion the person asked for: no jump of its own', async () => {
    await open();
    await edit();
    await pressPick();
    expect(scroll.mock.lastCall![0]).toEqual({ block: 'start' });
  });

  it('a map that comes late takes the focus only from the button that asked for it', async () => {
    await open({ mapReady: false });
    await edit();
    await pressPick();
    expect(shown()?.querySelector('.saved-places-map')).toBeTruthy();
    const name = document.getElementById('saved-location-name')!;
    name.focus();
    await finishStyle();
    expect(document.activeElement).toBe(name);
  });

  it('a map that comes late takes it when the person waited', async () => {
    await open({ mapReady: false });
    await edit();
    await pressPick();
    await finishStyle();
    expect(document.activeElement).toBe(theMap().getCanvas());
  });

  it('Enter held a little long on the button does not choose the middle of the map', async () => {
    await open();
    await edit();
    await pressPick();
    const enter = (repeat: boolean) => act(async () => {
      theMap().getCanvas().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }));
    });
    await enter(true);
    expect(geocode.gates).toHaveLength(0);
    expect(shown()?.textContent).toContain(common('web.tap_map_to_select'));
    await enter(false);
    expect(geocode.gates).toHaveLength(1);
  });

  it('there is a way back without a point, and the form is as it was', async () => {
    await open();
    await edit();
    await pressPick();
    await press(getButton(web('account.back_to_form')));
    expect(shown()?.contains(getField(common('web.address')))).toBe(true);
    expect(document.activeElement).toBe(pick());
    expect((getField(common('web.address')) as HTMLInputElement).value).toContain('Prado');
    expect(screenText()).not.toContain(common('web.tap_map_to_select'));
  });
});

describe('a point of the map', { timeout: 30_000 }, () => {
  it('says its address by the map, and "Usar este punto" goes back to the form that has it', async () => {
    await open();
    await edit();
    await pressPick();
    const words = shown()!;
    await tapMap();
    // Its address is on its way: the button waits for it.
    expect(words.textContent).toContain(web('track.stop_picker_resolving'));
    expect(getButton(web('account.use_point')).getAttribute('aria-busy')).toBe('true');
    scroll.mockClear();
    await press(getButton(web('account.use_point')));
    expect(scroll).not.toHaveBeenCalled();

    await answer('Calle Vieja, Vedado');
    expect(words.textContent).toContain('Calle Vieja, Vedado');
    // The person looks at the point, or taps another: nothing moves by itself.
    expect(scroll).not.toHaveBeenCalled();
    await press(getButton(web('account.use_point')));
    expect(shown()?.contains(getField(common('web.address')))).toBe(true);
    expect((getField(common('web.address')) as HTMLInputElement).value).toContain('Calle Vieja');
    expect(document.activeElement).toBe(pick());

    await press(getButton(common('save')));
    await waitFor(() => expect(saved).toEqual([expect.objectContaining({ label: 'Museo', address: 'Calle Vieja, Vedado', latitude: POINT.lat, longitude: POINT.lng })]), 8000);
  });

  it('while its address is on its way, Save does not keep the previous place', async () => {
    await open();
    await edit();
    await pressPick();
    await tapMap();
    expect((getButton(common('save')) as HTMLButtonElement).disabled).toBe(true);
    await answer(null);
    expect((getButton(common('save')) as HTMLButtonElement).disabled).toBe(false);
  });

  it('an address that never comes does not keep the person there: the point is used without it', async () => {
    await open();
    await edit();
    await pressPick();
    vi.useFakeTimers();
    await tapMap();
    await advance(7_900);
    expect(getButton(web('account.use_point')).getAttribute('aria-busy')).toBe('true');
    await advance(200);
    expect(shown()?.textContent).toContain(tr('location.no_address', { ns: 'common' }));
    expect(getButton(web('account.use_point')).getAttribute('aria-busy')).toBeNull();
    expect((getButton(common('save')) as HTMLButtonElement).disabled).toBe(false);
    // Too late: the point already has its text.
    await answer('Calle Vieja, Vedado');
    expect((getField(common('web.address')) as HTMLInputElement).value).not.toContain('Calle Vieja');
  });

  it('leaving the map from the form lets go of a point on its way, and Save is back', async () => {
    await open();
    await edit();
    await pressPick();
    await tapMap();
    await press(getButton(common('web.selecting_on_map')));
    expect((getButton(common('save')) as HTMLButtonElement).disabled).toBe(false);
    await answer('Calle Vieja, Vedado');
    expect((getField(common('web.address')) as HTMLInputElement).value).toContain('Prado');
  });

  it('opened again, the map asks for a point: the one of before is not said', async () => {
    await open();
    await edit();
    await pressPick();
    await tapMap();
    await answer('Calle Vieja, Vedado');
    await press(getButton(web('account.use_point')));
    await pressPick();
    expect(shown()?.textContent).toContain(common('web.tap_map_to_select'));
    expect(shown()?.textContent).not.toContain('Calle Vieja');
  });
});
