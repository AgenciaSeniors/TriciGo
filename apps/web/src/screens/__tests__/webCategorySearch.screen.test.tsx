import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { clearPoiCaches } from '@tricigo/utils';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';

let backend: FakeSupabase;
const blood = { place_name: 'Banco de Sangre Provincial', address: 'Calle 19 #707', latitude: 23.132, longitude: -82.39, matchedCategory: 'hospital', source: 'google' };
beforeEach(async () => {
  localStorage.clear();
  clearPoiCaches();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/search_streets', () => json([{ name: 'Blanco', address: 'Blanco e/ Virtudes y Animas', latitude: 23.14, longitude: -82.36 }]));
  backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([
    { name: 'Banco Metropolitano', address: 'Obispo 257', latitude: 23.1381, longitude: -82.354, category: 'bank', tricigo_category: 'bank' },
  ]));
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [blood,
    { place_name: 'Banco Metropolitano', address: 'Obispo 257', latitude: 23.138, longitude: -82.354, matchedCategory: 'point_of_interest', source: 'google' },
  ] }));
  await backend.signIn({ id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' });
});

const render = () => renderScreen(AddressAutocomplete, { onSelect: vi.fn(), placeholder: 'Buscar', mapboxToken: '', predictions: [{ address: 'Banco de Sangre del Cerro', latitude: 23.11, longitude: -82.38 }], savedLocations: [{ label: 'Banco de Sangre guardado', address: 'Cerro', latitude: 23.11, longitude: -82.38 }] });

describe('web category search (TG-105)', () => {
  it('filters each source before dedupe and hides history for banco', async () => {
    await render();
    getField('Buscar').focus();
    await flush();
    await waitFor(() => getByText('Banco de Sangre guardado'));
    await typeInto(getField('Buscar'), 'banco');
    await waitFor(() => getByText('Banco Metropolitano'), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
    expect(screenText()).not.toContain('Blanco');
    expect(screenText().match(/Banco Metropolitano/g)).toHaveLength(1);
  }, 20000);

  it('keeps name searches and clears old blood banks immediately for banco, including cached searches', async () => {
    await render();
    const field = getField('Buscar');
    await typeInto(field, 'banco');
    await waitFor(() => getByText('Banco Metropolitano'), 8000);
    await typeInto(field, 'banco de sangre');
    await waitFor(() => getByText('Banco de Sangre Provincial'), 8000);
    await typeInto(field, 'banco');
    expect(screenText()).not.toContain('Banco de Sangre');
    await waitFor(() => getByText('Banco Metropolitano'), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
  }, 20000);

  it('leaves the category list empty when no source knows a bank', async () => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [blood] }));
    await render();
    await typeInto(getField('Buscar'), 'banco');
    await waitFor(() => expect(screenText()).toContain('No se encontraron direcciones'), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
    expect(screenText()).not.toContain('Blanco');
  }, 20000);
});

it('offers the same eight shortcuts in order and searches the Spanish bank term', async () => {
  await renderScreen(AddressAutocomplete, { onSelect: vi.fn(), placeholder: 'Buscar', mapboxToken: '' });
  expect(screenText()).not.toContain('Buscar cerca');
  expect(document.querySelector('[aria-label="Bancos"]')).toBeNull();
  getField('Buscar').focus();
  await flush();
  const labels = ['Hospitales', 'Farmacias', 'Restaurantes', 'Hoteles', 'Parques', 'Terminales', 'Bancos', 'Cafeterías'];
  const buttons = labels.map((label) => getButton(label));
  expect(buttons.map((b) => b.textContent?.trim())).toEqual(labels.map((label) => expect.stringContaining(label)));
  for (let i = 1; i < buttons.length; i++) expect(buttons[i - 1]!.compareDocumentPosition(buttons[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const bankShortcut = getButton('Bancos');
  expect(bankShortcut.style.minHeight).toBe('44px');
  expect(bankShortcut.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
  expect(document.activeElement).toBe(getField('Buscar'));
  await press(bankShortcut);
  await flush();
  expect((getField('Buscar') as HTMLInputElement).value).toBe('banco');
  await waitFor(() => getByText('Banco Metropolitano'), 8000);
  expect(screenText()).not.toContain('Banco de Sangre');
  expect(getByText('Banco Metropolitano').closest('[role="listbox"]')).not.toBeNull();
}, 20000);

it('places shortcuts after predictions, saved locations and recents, and closes on outside click', async () => {
  localStorage.setItem('tricigo_recent_addresses', JSON.stringify([
    { place_name: 'Hotel reciente', address: 'Calle 23 #100', latitude: 23.14, longitude: -82.39 },
  ]));
  await render();
  expect(screenText()).not.toContain('Buscar cerca');
  getField('Buscar').focus();
  await flush();
  const firstShortcut = getButton('Hospitales');
  for (const label of ['Banco de Sangre del Cerro', 'Banco de Sangre guardado', 'Hotel reciente']) {
    expect(getByText(label).compareDocumentPosition(firstShortcut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(firstShortcut.closest('[role="listbox"]')).toBeNull();
  expect(firstShortcut.closest('[role="group"]')).not.toBeNull();
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await flush();
  expect(screenText()).not.toContain('Buscar cerca');
});

// Cross-review R1: the street fallback is not a new category query.
describe('R1 original category intent survives street fallback and cache', () => {
  for (const warmWithCategory of [false, true]) {
    it(`R1 keeps Hospital street with ${warmWithCategory ? 'category-warmed' : 'cold'} cache`, async () => {
      backend.onPath('/rest/v1/rpc/find_intersection_point', () => json([]));
      backend.onPath('/rest/v1/rpc/search_streets', () => json([]));
      backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
      backend.onFunction('search-places-google', () => json({ source: 'live', data: [
        { place_name: 'Calle Hospital', address: 'Calle Hospital, La Habana', latitude: 23.138, longitude: -82.365, matchedCategory: 'route', source: 'google' },
      ] }));
      await render();
      const field = getField('Buscar');
      if (warmWithCategory) {
        await typeInto(field, 'Hospital');
        await waitFor(() => expect(screenText()).toContain('No se encontraron direcciones'), 8000);
        expect(screenText()).not.toContain('Calle Hospital');
      }
      const before = backend.calls('search-places-google').length;
      await typeInto(field, 'Hospital e/ Zanja y San Francisco');
      await waitFor(() => getByText('Calle Hospital'), 8000);
      expect(backend.requests.some((r) => r.path.includes('find_intersection_point'))).toBe(true);
      if (warmWithCategory) expect(backend.calls('search-places-google')).toHaveLength(before);
      // The isolated category must not inherit the fallback's street rows.
      await typeInto(field, 'hospital');
      await waitFor(() => expect(screenText()).toContain('No se encontraron direcciones'), 8000);
      expect(screenText()).not.toContain('Calle Hospital');
      // A second complete address reuses the same raw cache without losing the street.
      const cachedCalls = backend.calls('search-places-google').length;
      await typeInto(field, 'Hospital e/ Zanja y San Francisco');
      await waitFor(() => getByText('Calle Hospital'), 8000);
      expect(backend.calls('search-places-google')).toHaveLength(cachedCalls);
    }, 30000);
  }
});

it('R2 keeps only the explicitly typed bank from Nominatim', async () => {
  backend.onPath('/rest/v1/rpc/search_streets', () => json([]));
  backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [] }));
  const originalFetch = globalThis.fetch;
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://nominatim.openstreetmap.org/search?')) {
      return Promise.resolve(json([
        { class: 'amenity', type: 'bank', namedetails: { name: 'BANDEC' }, display_name: 'BANDEC, Calle Galiano, La Habana', lat: '23.14', lon: '-82.36' },
        { class: 'amenity', type: 'hospital', namedetails: { name: 'Banco de Sangre Nominatim' }, display_name: 'Banco de Sangre Nominatim, Vedado', lat: '23.15', lon: '-82.39' },
        { class: 'highway', type: 'residential', namedetails: { name: 'Blanco Nominatim' }, display_name: 'Blanco Nominatim, La Habana', lat: '23.12', lon: '-82.38' },
        { class: 'amenity', type: 'unknown', namedetails: { name: 'Banco sin categoría' }, display_name: 'Banco sin categoría, Cerro', lat: '23.11', lon: '-82.4' },
      ]));
    }
    return originalFetch(input, init);
  });
  try {
    await render();
    await typeInto(getField('Buscar'), 'banco');
    await waitFor(() => getByText('BANDEC'), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
    expect(screenText()).not.toContain('Blanco Nominatim');
    expect(screenText()).not.toContain('Banco sin categoría');
  } finally {
    fetchSpy.mockRestore();
  }
}, 20000);

it('R3 erasing an in-flight search stops the spinner and ignores its old response', async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let started = false;
  backend.onFunction('search-places-google', async () => {
    started = true;
    await pending;
    return json({ source: 'live', data: [blood] });
  });
  await render();
  const field = getField('Buscar');
  try {
    await typeInto(field, 'banco');
    await waitFor(() => expect(started).toBe(true), 8000);
    expect(document.querySelector('div[style*="address-spin"]')).not.toBeNull();
    await typeInto(field, '');
    release();
    await flush();
    await waitFor(() => expect(document.querySelector('div[style*="address-spin"]')).toBeNull(), 8000);
    expect(screenText()).not.toContain('Banco de Sangre Provincial');
    expect(screenText()).not.toContain('Banco Metropolitano');
  } finally {
    release();
  }
}, 20000);

it('R2 maps OSM bus stations to transport and excludes incompatible Nominatim rows', async () => {
  backend.onPath('/rest/v1/rpc/search_streets', () => json([]));
  backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [] }));
  const originalFetch = globalThis.fetch;
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://nominatim.openstreetmap.org/search?')) {
      return Promise.resolve(json([
        { class: 'amenity', type: 'bus_station', namedetails: { name: 'Terminal de Omnibus Nacional OSM' }, display_name: 'Terminal de Omnibus Nacional OSM, La Habana', lat: '23.14', lon: '-82.36' },
        { class: 'highway', type: 'residential', namedetails: { name: 'Calle Terminal OSM' }, display_name: 'Calle Terminal OSM, La Habana', lat: '23.12', lon: '-82.38' },
        { class: 'amenity', type: 'hospital', namedetails: { name: 'Hospital Terminal OSM' }, display_name: 'Hospital Terminal OSM, Vedado', lat: '23.15', lon: '-82.39' },
        { class: 'unknown', type: 'bus_station', namedetails: { name: 'Terminal sin clase OSM' }, display_name: 'Terminal sin clase OSM, Cerro', lat: '23.11', lon: '-82.40' },
      ]));
    }
    return originalFetch(input, init);
  });
  try {
    await render();
    await typeInto(getField('Buscar'), 'terminal de ómnibus');
    await waitFor(() => getByText('Terminal de Omnibus Nacional OSM'), 8000);
    expect(screenText()).not.toContain('Calle Terminal OSM');
    expect(screenText()).not.toContain('Hospital Terminal OSM');
    expect(screenText()).not.toContain('Terminal sin clase OSM');
  } finally {
    fetchSpy.mockRestore();
  }
}, 20000);

it('R2 keeps Nominatim pharmacies and excludes incompatible and unknown categories', async () => {
  backend.onPath('/rest/v1/rpc/search_streets', () => json([]));
  backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [] }));
  const originalFetch = globalThis.fetch;
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://nominatim.openstreetmap.org/search?')) {
      return Promise.resolve(json([
        { class: 'amenity', type: 'pharmacy', namedetails: { name: 'Farmacia OSM' }, display_name: 'Farmacia OSM, Calle Galiano, La Habana', lat: '23.14', lon: '-82.36' },
        { class: 'tourism', type: 'museum', namedetails: { name: 'Museo de la Farmacia OSM' }, display_name: 'Museo de la Farmacia OSM, La Habana', lat: '23.15', lon: '-82.39' },
        { class: 'amenity', type: 'unknown', namedetails: { name: 'Farmacia sin categoría OSM' }, display_name: 'Farmacia sin categoría OSM, Cerro', lat: '23.11', lon: '-82.40' },
      ]));
    }
    return originalFetch(input, init);
  });
  try {
    await render();
    await typeInto(getField('Buscar'), 'farmacia');
    await waitFor(() => getByText('Farmacia OSM'), 8000);
    expect(screenText()).not.toContain('Museo de la Farmacia OSM');
    expect(screenText()).not.toContain('Farmacia sin categoría OSM');
  } finally {
    fetchSpy.mockRestore();
  }
}, 20000);

describe('TG-33 · reconnecting with a web category open', () => {
  const matanzas = { latitude: 23.046, longitude: -81.578 };
  const hotel = {
    place_name: 'Hotel de prueba Matanzas', address: 'Calle de prueba, Matanzas',
    latitude: 23.047, longitude: -81.578, matchedCategory: 'lodging', source: 'google',
  };
  const unavailable = () => json({ error: 'unavailable' }, { status: 503 });
  const recovered = () => json({ source: 'live', data: [hotel] });
  const reconnect = async () => {
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('online'));
    });
    await flush();
  };

  const hotelPoi = () => json([{
    name: hotel.place_name, address: hotel.address, latitude: hotel.latitude, longitude: hotel.longitude,
    category: 'hotel', tricigo_category: 'hotel', matched_category: 'hotel', match_reason: 'category_only',
  }]);

  async function emptyCategory(failed: 'places' | 'pois' | 'none' = 'places') {
    backend.onPath('/rest/v1/rpc/search_streets', () => json([]));
    backend.onPath('/rest/v1/rpc/search_pois_smart', failed === 'pois' ? unavailable : () => json([]));
    backend.onFunction('search-places-google', failed === 'places' ? unavailable : () => json({ source: 'live', data: [] }));
    const onSelect = vi.fn();
    await renderScreen(AddressAutocomplete, { onSelect, placeholder: 'Buscar', mapboxToken: '', proximity: matanzas });
    await typeInto(getField('Buscar'), 'hotel');
    await waitFor(() => getByText('No se encontraron direcciones'), 8000);
    expect(backend.calls('search-places-google')).toHaveLength(1);
    return onSelect;
  }

  it('recovers Matanzas results without retyping or starting a second session', async () => {
    const onSelect = await emptyCategory();
    backend.onFunction('search-places-google', recovered);
    await reconnect();
    const calls = backend.calls('search-places-google');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toEqual(calls[0]!.body);
    expect(calls[1]!.body).toMatchObject({ query: 'hotel', proximity: matanzas });
    await waitFor(() => getByText(hotel.place_name));
    await reconnect();
    expect(backend.calls('search-places-google')).toHaveLength(2);
    expect(onSelect).not.toHaveBeenCalled();
    await press(getByText(hotel.place_name));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ latitude: hotel.latitude, longitude: hotel.longitude }));
  });

  it('does not keep a failed provider answer when the rider types the category again', async () => {
    await emptyCategory();
    backend.onFunction('search-places-google', recovered);
    await typeInto(getField('Buscar'), '');
    await typeInto(getField('Buscar'), 'hotel');
    await waitFor(() => getByText(hotel.place_name), 3000);
  });

  it('does not repeat a successful empty search on reconnect', async () => {
    await emptyCategory('none');
    await reconnect();
    expect(backend.calls('search-places-google')).toHaveLength(1);
  });

  it('recovers from a failed POI lookup while keeping a successful empty places answer', async () => {
    await emptyCategory('pois');
    backend.onPath('/rest/v1/rpc/search_pois_smart', hotelPoi);
    await reconnect();
    await waitFor(() => getByText(hotel.place_name));
    expect(backend.calls('search-places-google')).toHaveLength(1);
  });

  it('leaves usable POIs alone when only the places provider fails', async () => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', hotelPoi);
    backend.onFunction('search-places-google', unavailable);
    await renderScreen(AddressAutocomplete, { onSelect: vi.fn(), placeholder: 'Buscar', mapboxToken: '', proximity: matanzas });
    await typeInto(getField('Buscar'), 'hotel');
    await waitFor(() => getByText(hotel.place_name));
    await reconnect();
    expect(backend.calls('search-places-google')).toHaveLength(1);
    expect(screenText()).toContain(hotel.place_name);
  });

  function holdLookup() {
    let deliver!: (response: Response) => void;
    backend.onFunction('search-places-google', () => new Promise<Response>((resolve) => { deliver = resolve; }));
    return {
      started: () => waitFor(() => expect(deliver).toBeTypeOf('function')),
      finish: async (response = recovered()) => {
        await act(async () => { deliver(response); });
        await flush();
      },
    };
  }

  const tapOutside = () => act(async () => {
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    getField('Buscar').blur();
  });
  const comeBack = () => act(async () => { getField('Buscar').focus(); });

  async function typeHotel() {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
    const first = holdLookup();
    await renderScreen(AddressAutocomplete, { onSelect: vi.fn(), placeholder: 'Buscar', mapboxToken: '', proximity: matanzas });
    await comeBack();
    await typeInto(getField('Buscar'), 'hotel');
    return first;
  }

  it.each(['before the lookup starts', 'while the provider answers'])('lists the places for a rider who left the field and came back %s', async (moment) => {
    const first = await typeHotel();
    if (moment === 'while the provider answers') await first.started();
    else expect(backend.calls('search-places-google')).toHaveLength(0);
    await tapOutside();
    await comeBack();
    await first.started();
    await first.finish();
    await waitFor(() => getByText(hotel.place_name));
    expect(backend.calls('search-places-google')).toHaveLength(1);
  });

  it('keeps the list closed for a rider who left the field and did not come back', async () => {
    const first = await typeHotel();
    await first.started();
    await tapOutside();
    await first.finish();
    expect(screenText()).not.toContain(hotel.place_name);
    // The answer is there for whenever the rider returns.
    await comeBack();
    expect(screenText()).toContain(hotel.place_name);
    expect(backend.calls('search-places-google')).toHaveLength(1);
  });

  it('forgets an event from before leaving the field', async () => {
    const first = await reconnectBeforeResponse();
    await tapOutside();
    await comeBack();
    await first.finish(unavailable());
    await waitFor(() => getByText('No se encontraron direcciones'));
    expect(backend.calls('search-places-google')).toHaveLength(1);
  });

  it('counts an event from after coming back', async () => {
    const first = await typeHotel();
    await first.started();
    await tapOutside();
    await comeBack();
    await reconnect();
    backend.onFunction('search-places-google', recovered);
    await first.finish(unavailable());
    await waitFor(() => getByText(hotel.place_name), 2000);
    expect(backend.calls('search-places-google')).toHaveLength(2);
  });

  async function reconnectBeforeResponse() {
    const first = await typeHotel();
    await first.started();
    await reconnect();
    expect(backend.calls('search-places-google')).toHaveLength(1);
    return first;
  }

  it('retries once when online arrives before the initial failure', async () => {
    const first = await reconnectBeforeResponse();
    backend.onFunction('search-places-google', recovered);
    await first.finish(unavailable());
    await waitFor(() => getByText(hotel.place_name), 2000);
    const calls = backend.calls('search-places-google');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toEqual(calls[0]!.body);
  });

  it('waits for a fresh event after a failed retry despite duplicate online events in flight', async () => {
    const first = await reconnectBeforeResponse();
    const retry = holdLookup();
    await first.finish(unavailable());
    await retry.started();
    backend.onFunction('search-places-google', recovered);
    await reconnect();
    await retry.finish(unavailable());
    await waitFor(() => getByText('No se encontraron direcciones'));
    expect(backend.calls('search-places-google')).toHaveLength(2);
    await reconnect();
    await waitFor(() => getByText(hotel.place_name));
    expect(backend.calls('search-places-google')).toHaveLength(3);
  });

  it.each(['success', 'empty'])('does not repeat a valid %s answer after an early event', async (outcome) => {
    const first = await reconnectBeforeResponse();
    await first.finish(outcome === 'success' ? recovered() : json({ source: 'live', data: [] }));
    await waitFor(() => getByText(outcome === 'success' ? hotel.place_name : 'No se encontraron direcciones'));
    expect(backend.calls('search-places-google')).toHaveLength(1);
  });

  it.each(['dismissed', 'cleared'])('drops the queued event when the box is %s', async (action) => {
    const first = await reconnectBeforeResponse();
    backend.onFunction('search-places-google', recovered);
    if (action === 'dismissed') {
      await act(async () => { getField('Buscar').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    } else {
      await typeInto(getField('Buscar'), '');
    }
    await first.finish(unavailable());
    expect(screenText()).not.toContain('No se encontraron direcciones');
    expect(backend.calls('search-places-google')).toHaveLength(1);
  });

  it('does not carry the event over to a new category', async () => {
    const first = await reconnectBeforeResponse();
    backend.onFunction('search-places-google', unavailable);
    await typeInto(getField('Buscar'), 'farmacia');
    await first.finish(unavailable());
    await waitFor(() => getByText('No se encontraron direcciones'));
    const calls = backend.calls('search-places-google');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toMatchObject({ query: 'farmacia' });
  });

  async function retryInFlight() {
    const onSelect = await emptyCategory();
    const retry = holdLookup();
    await reconnect();
    await retry.started();
    return { onSelect, finish: retry.finish };
  }

  it('keeps the box closed if dismissed during the retry', async () => {
    const { onSelect, finish } = await retryInFlight();
    await act(async () => { getField('Buscar').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await finish();
    expect(screenText()).not.toContain(hotel.place_name);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('keeps the newer query when a retry resolves late', async () => {
    const { onSelect, finish } = await retryInFlight();
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [{ ...blood, ...matanzas }] }));
    await typeInto(getField('Buscar'), 'banco de sangre');
    await waitFor(() => getByText(blood.place_name));
    await finish();
    expect(screenText()).toContain(blood.place_name);
    expect(screenText()).not.toContain(hotel.place_name);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('does not retry a dismissed field', async () => {
    await emptyCategory();
    await act(async () => { getField('Buscar').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await reconnect();
    expect(backend.calls('search-places-google')).toHaveLength(1);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });
});
