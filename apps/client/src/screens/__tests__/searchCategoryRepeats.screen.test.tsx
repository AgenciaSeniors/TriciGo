// ============================================================
// TG-105, part 2, in the rider's search sheet (AddressSearchInput).
//
// 1. "Bancos" (BUSCAR CERCA) searches "banco", and every source answered it
//    by name: Google gave two blood banks among the banks, the street search
//    gave the street "Blanco" and our places a blood bank (capture pas2/12).
//    The list now shows banks.
// 2. A suggestion that is the same place as a row of Recientes is not listed
//    twice (capture pas/11: "23 y 12" under both).
// 3. Codex on #1467: the rows of a category search are chosen by category
//    before any dedupe (a copy without the category hid the bank our places
//    knew), and nothing listed after that choice brings another kind of place
//    back by name: not the history, not the fallback when no row is of the
//    category.
//
// The real component and @tricigo/utils run against a fake backend over HTTP.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { networkAttempts } from '@tricigo/screen-test/network';
import { clearPoiCaches } from '@tricigo/utils';
import { AddressSearchInput } from '@/components/AddressSearchInput';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

vi.setConfig({ testTimeout: 30000 });

const HABANA = { latitude: 23.1352, longitude: -82.3597 };

// The last-resort geocoder of the sheet (searchAddress: Mapbox, then
// Nominatim). It answers by name and knows no category.
const askedGeocoder = (url: string) => /nominatim\.openstreetmap\.org|api\.mapbox\.com/.test(url);

// What the Google Edge Function answered for "banco" (capture pas2/12), with
// the type Google gives each row as `matchedCategory`.
const GOOGLE_BANCO = [
  { place_name: 'Banco Central de Cuba', address: 'Calle Cuba #402, La Habana', latitude: 23.1395, longitude: -82.3508, matchedCategory: 'bank' },
  { place_name: 'Banco de Crédito y Comercio', address: 'Calle Amargura #158, La Habana', latitude: 23.1389, longitude: -82.3517, matchedCategory: 'bank' },
  { place_name: 'Banco de Sangre Provincial', address: 'Calle 19 #707, Vedado, La Habana', latitude: 23.1320, longitude: -82.3900, matchedCategory: 'health' },
  { place_name: 'Banco Financiero Internacional', address: 'Calle Línea #1, Vedado, La Habana', latitude: 23.1440, longitude: -82.3830, matchedCategory: 'finance' },
  { place_name: 'Banco de Sangre Municipal', address: 'Calle Infanta #1050, La Habana', latitude: 23.1300, longitude: -82.3800, matchedCategory: 'hospital' },
].map((r) => ({ ...r, source: 'google' }));

// What search_streets answers for "banco": a fuzzy street.
const STREET_BLANCO = {
  name: 'Blanco',
  address: 'Blanco e/ Virtudes y Animas',
  municipality: 'Centro Habana',
  province: 'La Habana',
  latitude: 23.1405,
  longitude: -82.3590,
};

// What search_pois_smart answers for "banco": a bank by category and a blood
// bank by name.
const POIS_BANCO = [
  { name: 'BANDEC Sucursal Galiano', address: 'Galiano #305', municipality: 'Centro Habana', province: 'La Habana', latitude: 23.1370, longitude: -82.3640, category: 'bank', tricigo_category: 'bank', match_reason: 'category_only', matched_category: 'bank' },
  { name: 'Banco de Sangre del Hospital Calixto García', address: 'Avenida Universidad', municipality: 'Plaza de la Revolución', province: 'La Habana', latitude: 23.1350, longitude: -82.3920, category: 'blood_bank', tricigo_category: 'hospital', match_reason: 'name_prefix', matched_category: 'bank' },
];

let backend: FakeSupabase;

beforeEach(async () => {
  clearPoiCaches();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/search_streets', () => json([STREET_BLANCO]));
  backend.onPath('/rest/v1/rpc/search_pois_smart', () => json(POIS_BANCO));
  backend.onFunction('search-places-google', () => json({ source: 'live', data: GOOGLE_BANCO }));
  await backend.signIn(RIDER);
});

describe('"Bancos" shows banks (TG-105)', () => {
  it('the quick search lists the banks, never a blood bank or the street "Blanco"', async () => {
    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, near: HABANA, savedLocations: [], recentAddresses: [] });
    await press(getButton(tr('ride.cat_banks', { ns: 'rider' })));

    await waitFor(() => getByText('Banco Central de Cuba'), 8000);
    await waitFor(() => getByText('BANDEC Sucursal Galiano'), 8000);
    const text = screenText();
    expect(text).toContain('Banco de Crédito y Comercio');
    expect(text).toContain('Banco Financiero Internacional');
    expect(text).not.toContain('Banco de Sangre');
    expect(text).not.toContain('Blanco');
  });

  it('typing "bancos" does the same', async () => {
    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, near: HABANA, savedLocations: [], recentAddresses: [] });
    await typeInto(getField('Buscar dirección...'), 'bancos');

    await waitFor(() => getByText('Banco Central de Cuba'), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
    expect(screenText()).not.toContain('Blanco');
  });

  it('a search that names a blood bank still finds it', async () => {
    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, near: HABANA, savedLocations: [], recentAddresses: [] });
    await typeInto(getField('Buscar dirección...'), 'banco de sangre');

    await waitFor(() => getByText('Banco de Sangre Provincial'), 8000);
  });

  // The list keeps the rows of the last search while the next one waits for
  // its debounce. Going from "banco de sangre" to "banco" must not show the
  // blood banks of the search before, not even for that moment.
  it('going from "banco de sangre" to "banco" never shows the blood banks of the search before', async () => {
    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, near: HABANA, savedLocations: [], recentAddresses: [] });
    const field = getField('Buscar dirección...');
    await typeInto(field, 'banco de sangre');
    await waitFor(() => getByText('Banco de Sangre Provincial'), 8000);

    await typeInto(field, 'banco');
    expect(screenText()).not.toContain('Banco de Sangre');
    await waitFor(() => getByText('Banco Central de Cuba'), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
  });

  // Codex R1 on #1467. Google gives "Banco Metropolitano" a type we do not
  // know; search_pois_smart gives the same bank, 11 m away, as a bank. The
  // dedupe kept the Google copy and the category filter then dropped it, so
  // the bank was gone and only "Banco Popular de Ahorro" was listed.
  it('a bank that Google lists without its type and our places list as a bank stays', async () => {
    backend.onFunction('search-places-google', () => json({
      source: 'live',
      data: [
        { place_name: 'Banco Metropolitano', address: 'Calle Obispo #257, La Habana', latitude: 23.1380, longitude: -82.3540, matchedCategory: 'point_of_interest', source: 'google' },
        { place_name: 'Banco Popular de Ahorro', address: 'Calle Galiano #102, La Habana', latitude: 23.1400, longitude: -82.3660, matchedCategory: 'bank', source: 'google' },
      ],
    }));
    backend.onPath('/rest/v1/rpc/search_streets', () => json([]));
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([
      { name: 'Banco Metropolitano', address: 'Obispo 257', municipality: 'La Habana Vieja', province: 'La Habana', latitude: 23.1381, longitude: -82.3540, category: 'bank', tricigo_category: 'bank', match_reason: 'name_prefix', matched_category: 'bank' },
    ]));

    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, near: HABANA, savedLocations: [], recentAddresses: [] });
    await press(getButton(tr('ride.cat_banks', { ns: 'rider' })));

    await waitFor(() => getByText('Banco Popular de Ahorro'), 8000);
    await waitFor(() => getByText('Banco Metropolitano'), 8000);
    // Once: the two copies of the bank are one place.
    expect(screenText().match(/Banco Metropolitano/g)).toHaveLength(1);
  });

  // When no source has a row of the category, the list is empty: the blood
  // banks that came back by name stay out, and the last-resort geocoder,
  // which answers by name too and knows no category, is not asked.
  it('with no bank anywhere it shows no other place and asks no fallback geocoder', async () => {
    backend.onFunction('search-places-google', () => json({ source: 'live', data: GOOGLE_BANCO.filter((r) => r.place_name.startsWith('Banco de Sangre')) }));
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json(POIS_BANCO.filter((r) => r.tricigo_category !== 'bank')));

    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, near: HABANA, savedLocations: [], recentAddresses: [] });
    await press(getButton(tr('ride.cat_banks', { ns: 'rider' })));

    await waitFor(() => getByText(tr('home.no_address_results', { ns: 'rider' })), 8000);
    const text = screenText();
    expect(text).not.toContain('Banco de Sangre');
    expect(text).not.toContain('Blanco');
    expect(networkAttempts().filter(askedGeocoder)).toEqual([]);
  });

  // Every source answered by name only (no row with a category at all): the
  // last-resort geocoder used to be asked, and it answers by name too.
  it('answered only by name, it lists nothing and asks no fallback geocoder', async () => {
    backend.onFunction('search-places-google', () => json({
      source: 'live',
      data: [{ place_name: 'Banco de Sangre Provincial', address: 'Calle 19 #707, Vedado, La Habana', latitude: 23.1320, longitude: -82.3900, matchedCategory: 'point_of_interest', source: 'google' }],
    }));
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));

    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, near: HABANA, savedLocations: [], recentAddresses: [] });
    await press(getButton(tr('ride.cat_banks', { ns: 'rider' })));

    await waitFor(() => getByText(tr('home.no_address_results', { ns: 'rider' })), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
    expect(screenText()).not.toContain('Blanco');
    expect(networkAttempts().filter(askedGeocoder)).toEqual([]);
  });
});

// Codex R2 on #1467. The history rows (Sugeridos, guardados, Recientes) carry
// no category, so in a category search they only match by name: "Bancos"
// listed a blood bank from the history above the banks. A search that names
// the blood bank still finds it there.
describe('the history in a category search (TG-105)', () => {
  const BLOOD_BANK_HISTORY = {
    recent: {
      text: 'Banco de Sangre Provincial, Vedado',
      props: { recentAddresses: [{ address: 'Banco de Sangre Provincial, Vedado', latitude: 23.1450, longitude: -82.4000, timestamp: Date.now() }] },
    },
    saved: {
      text: 'Banco de Sangre de Marianao, Marianao',
      props: { savedLocations: [{ label: 'Donar sangre', address: 'Banco de Sangre de Marianao, Marianao', latitude: 23.0800, longitude: -82.4300, kind: 'other' as const }] },
    },
    prediction: {
      text: 'Banco de Sangre del Cerro, Cerro',
      props: { predictions: [{ address: 'Banco de Sangre del Cerro, Cerro', latitude: 23.1100, longitude: -82.3800, reason: 'frequent' as const, score: 1 }] },
    },
  };

  for (const [source, { text, props }] of Object.entries(BLOOD_BANK_HISTORY)) {
    it(`a blood bank in the ${source} history stays out of "Bancos" and shows for "banco de sangre"`, async () => {
      await renderScreen(AddressSearchInput, {
        onSelect: vi.fn(),
        autoExpand: true,
        near: HABANA,
        savedLocations: [],
        recentAddresses: [],
        predictions: [],
        ...props,
      });
      await press(getButton(tr('ride.cat_banks', { ns: 'rider' })));
      await waitFor(() => getByText('Banco Central de Cuba'), 8000);
      await waitFor(() => getByText('BANDEC Sucursal Galiano'), 8000);
      expect(screenText()).not.toContain('Banco de Sangre');

      await typeInto(getField('Buscar dirección...'), 'banco de sangre');
      await waitFor(() => getByText(text), 8000);
    });
  }
});

describe('the same place is listed once in the idle sheet (TG-105)', () => {
  const RECENT_23_12 = { address: '23 y 12, 4JG2+X45, La Habana', latitude: 23.13921, longitude: -82.39537, timestamp: Date.now() };

  it('a suggestion that is a row of Recientes is not repeated under Sugeridos', async () => {
    await renderScreen(AddressSearchInput, {
      onSelect: vi.fn(),
      autoExpand: true,
      savedLocations: [],
      recentAddresses: [RECENT_23_12],
      predictions: [
        { address: '23 y 12, La Habana', latitude: 23.13925, longitude: -82.3954, reason: 'recent', score: 1 },
        { address: 'Hotel Nacional, La Habana', latitude: 23.143, longitude: -82.383, reason: 'frequent', score: 1 },
      ],
    });
    await waitFor(() => getByText('Recientes'));
    const text = screenText();
    expect(text.match(/23 y 12/g)).toHaveLength(1);
    expect(text).toContain('Hotel Nacional');
  });

  it('two different houses of one street both stay, however close', async () => {
    await renderScreen(AddressSearchInput, {
      onSelect: vi.fn(),
      autoExpand: true,
      savedLocations: [],
      recentAddresses: [{ address: 'Calle 23 #100, La Habana', latitude: 23.14, longitude: -82.39, timestamp: Date.now() }],
      predictions: [{ address: 'Calle 23 #110, La Habana', latitude: 23.14009, longitude: -82.39, reason: 'recent', score: 1 }],
    });
    await waitFor(() => getByText('Recientes'));
    expect(screenText()).toContain('Calle 23 #100');
    expect(screenText()).toContain('Calle 23 #110');
  });
});
