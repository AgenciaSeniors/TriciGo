// ============================================================
// TG-105, part 2, in the rider's search sheet (AddressSearchInput).
//
// 1. "Bancos" (BUSCAR CERCA) searches "banco", and every source answered it
//    by name: Google gave two blood banks among the banks, the street search
//    gave the street "Blanco" and our places a blood bank (capture pas2/12).
//    The list now shows banks.
// 2. A suggestion that is the same place as a row of Recientes is not listed
//    twice (capture pas/11: "23 y 12" under both).
//
// The real component and @tricigo/utils run against a fake backend over HTTP.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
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
