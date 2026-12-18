// ============================================================
// TG-105, full cross-review of #1387: two sources of an address that were still
// SENT as they came.
//
// R1-01: when no provider answers, AddressSearchInput asks Mapbox (or Nominatim)
// directly with `searchAddress`. Its rows did not go through the cleaning of the
// others: "4JG2+X45, Baracoa 97310" was the destination of the ride.
// R1-02: the web build of the app (WebAddressInput) showed an old recent clean
// and handed over its Plus code.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { WebAddressInput } from '@/components/WebAddressInput';

const RIDER = { id: '11111111-1111-4111-8111-111111111113', phone: '+5350000003' };
/** Far from every preset, so nothing but the text of the row can name it. */
const BARACOA = { latitude: 20.35, longitude: -74.5 };

vi.setConfig({ testTimeout: 30000 });

let backend: FakeSupabase;
let plainFetch: typeof fetch;

/** Only the direct call of `searchAddress` answers: Mapbox's geocoder, or Nominatim when Mapbox has nothing. */
function onlyTheFallbackAnswers(answer: { mapbox?: string; nominatim?: Record<string, unknown> }) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith('https://api.mapbox.com/search/geocode/v6/forward')) {
      const features = answer.mapbox ? [{ properties: { full_address: answer.mapbox }, geometry: { coordinates: [BARACOA.longitude, BARACOA.latitude] } }] : [];
      return new Response(JSON.stringify({ features }), { status: 200 });
    }
    if (url.startsWith('https://nominatim.openstreetmap.org/search')) {
      return new Response(JSON.stringify(answer.nominatim ? [{ lat: String(BARACOA.latitude), lon: String(BARACOA.longitude), ...answer.nominatim }] : []), { status: 200 });
    }
    return plainFetch(input, init);
  }) as typeof fetch;
}

beforeEach(async () => {
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'pk.screen-test');
  plainFetch = globalThis.fetch;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onFunction('search-places-google', () => json({ source: 'cache', data: [] }));
  await backend.signIn(RIDER);
});

afterEach(() => {
  globalThis.fetch = plainFetch;
  vi.unstubAllEnvs();
});

describe('the last-resort search of the app (TG-105, R1-01)', () => {
  for (const [query, full, shown] of [
    ['finca baracoa', '4JG2+X45, Baracoa 97310, Cuba', 'Cerca de Baracoa'],
    ['marti 12 baracoa', 'Calle Martí 12, Baracoa 97310, Cuba', 'Calle Martí 12, Baracoa'],
  ] as const) {
    it(`Mapbox "${full}" is shown and sent as "${shown}", with its own point`, async () => {
      onlyTheFallbackAnswers({ mapbox: full });
      const onSelect = vi.fn();
      await renderScreen(AddressSearchInput, { onSelect, autoExpand: true, savedLocations: [], recentAddresses: [] });
      await typeInto(getField('Buscar dirección...'), query);
      const row = await waitFor(() => getByText(shown), 8000);
      expect(screenText()).not.toMatch(/4JG2\+X45|97310/);
      await press(row);
      await flush();
      expect(onSelect.mock.calls[0]!.slice(0, 2)).toEqual([shown, BARACOA]);
      // Still a street row, as before: the rider confirms the pin.
      expect(onSelect.mock.calls[0]![2]).toMatchObject({ confirmPin: true });
    });
  }

  it('Nominatim: neither line has the postal code nor the country', async () => {
    onlyTheFallbackAnswers({ nominatim: { display_name: 'Faro Viejo, Calle Martí, Baracoa, Guantánamo, 97310, Cuba', address: { road: 'Calle Martí', city: 'Baracoa', state: 'Guantánamo' } } });
    const onSelect = vi.fn();
    await renderScreen(AddressSearchInput, { onSelect, autoExpand: true, savedLocations: [], recentAddresses: [] });
    await typeInto(getField('Buscar dirección...'), 'faro viejo');
    const row = await waitFor(() => getByText('Faro Viejo, Calle Martí, Baracoa, Guantánamo'), 8000);
    expect(screenText()).not.toMatch(/97310|, Cuba/);
    await press(row);
    await flush();
    expect(onSelect.mock.calls[0]![0]).not.toMatch(/97310|, Cuba/);
    expect(onSelect.mock.calls[0]![1]).toEqual(BARACOA);
  });
});

describe('an old recent in the web build of the app (TG-105, R1-02)', () => {
  it('is handed over as what the server resolves, with its own point', async () => {
    const onSelect = vi.fn();
    await renderScreen(WebAddressInput, { onSelect, placeholder: 'Buscar', recentAddresses: [{ address: '4JG2+X45, Baracoa, Cuba', ...BARACOA }] });
    getField('Buscar').focus();
    await flush();
    await press(await waitFor(() => getByText('Cerca de Baracoa')));
    await flush();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]![0]).toEqual({ address: 'Cerca de Baracoa', ...BARACOA });
    expect((getField('Buscar') as HTMLInputElement).value).toBe('Cerca de Baracoa');
  });
});
