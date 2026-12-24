import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, getField, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { clearPoiCaches } from '@tricigo/utils';
import { subtleText } from '@tricigo/theme';
import { act } from 'react';
import { Platform } from 'react-native';
import { themeStore } from '@/stores/theme.store';
import { WebAddressInput } from '@/components/WebAddressInput';
import { painted, textElement } from './renderedContrast';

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

const render = () => renderScreen(WebAddressInput, { onSelect: vi.fn(), placeholder: 'Buscar', recentAddresses: [{ address: 'Banco de Sangre del Cerro', latitude: 23.11, longitude: -82.38 }], savedLocations: [{ label: 'Banco de Sangre guardado', address: 'Cerro', latitude: 23.11, longitude: -82.38 }] });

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

  // Cross-review R1-01: the provider label follows the rows on screen, also while an edit
  // keeps a Google row and the next search has not answered.
  it('keeps «Powered by Google» while an edit keeps a Google row on screen', async () => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
    backend.onPath('/rest/v1/rpc/search_streets', () => json([]));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [
      { place_name: 'Banco Popular de Ahorro', address: 'Calle 23 #1052', latitude: 23.135, longitude: -82.383, matchedCategory: 'bank', source: 'google' },
    ] }));
    await render();
    const field = getField('Buscar');
    await typeInto(field, 'banco');
    await waitFor(() => getByText('Banco Popular de Ahorro'), 8000);
    expect(screenText()).toContain('Powered by Google');

    backend.onFunction('search-places-google', () => new Promise<Response>(() => {}));
    await typeInto(field, 'bancos');
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screenText()).toContain('Banco Popular de Ahorro');
    expect(screenText()).toContain('Powered by Google');
  }, 20000);

  // TG-100: the credit had a third grey of its own in the dark panel.
  it.each(['light', 'dark'] as const)('the credit of the provider takes the small grey of the panel in %s', async (scheme) => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
    backend.onPath('/rest/v1/rpc/search_streets', () => json([]));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [
      { place_name: 'Banco Popular de Ahorro', address: 'Calle 23 #1052', latitude: 23.135, longitude: -82.383, matchedCategory: 'bank', source: 'google' },
    ] }));
    themeStore.setState({ resolvedScheme: scheme } as never);
    try {
      await render();
      await typeInto(getField('Buscar'), 'banco');
      const credit = await waitFor(() => getByText('Powered by Google'), 8000);
      const probe = document.createElement('i');
      probe.style.color = subtleText[scheme];
      expect(credit.style.color || getComputedStyle(credit).color).toBe(probe.style.color);
      expect(credit.className).not.toMatch(/text-neutral-/);
    } finally {
      themeStore.setState({ resolvedScheme: 'light' } as never);
    }
  }, 20000);

  it('leaves the category list empty when no source knows a bank', async () => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [blood] }));
    await render();
    await typeInto(getField('Buscar'), 'banco');
    await waitFor(() => expect(screenText()).toContain('No encontramos resultados'), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
    expect(screenText()).not.toContain('Blanco');
  }, 20000);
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
        await waitFor(() => expect(screenText()).toContain('No encontramos resultados'), 8000);
        expect(screenText()).not.toContain('Calle Hospital');
      }
      const before = backend.calls('search-places-google').length;
      await typeInto(field, 'Hospital e/ Zanja y San Francisco');
      await waitFor(() => getByText('Calle Hospital'), 8000);
      expect(backend.requests.some((r) => r.path.includes('find_intersection_point'))).toBe(true);
      if (warmWithCategory) expect(backend.calls('search-places-google')).toHaveLength(before);
      // The isolated category must not inherit the fallback's street rows.
      await typeInto(field, 'hospital');
      await waitFor(() => expect(screenText()).toContain('No encontramos resultados'), 8000);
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

// TG-100 (cross-review pr1578-tg100-sync-c2, B3): the letters that match are a text of 13 px.
// Only the browser build highlights them.
describe.each(['light', 'dark'] as const)('the matched letters of a result, %s theme', (mode) => {
  const os = Platform.OS;
  beforeEach(() => { (Platform as { OS: string }).OS = 'web'; });
  afterEach(() => { (Platform as { OS: string }).OS = os; });

  it('reach 4.5:1', async () => {
    themeStore.setState({ resolvedScheme: mode } as never);
    await render();
    await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
    await typeInto(getField('Buscar'), 'banco');
    await waitFor(() => getByText('Banco Metropolitano'), 8000);
    const p = painted(textElement('Banco'), mode === 'light' ? '#ffffff' : '#11172A');
    expect(p.ratio, `${p.text} on ${p.background}`).toBeGreaterThanOrEqual(4.5);
  }, 20000);
});
