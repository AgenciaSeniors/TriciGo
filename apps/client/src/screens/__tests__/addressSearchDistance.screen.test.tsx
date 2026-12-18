import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, getField, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { AddressSearchInput } from '@/components/AddressSearchInput';

// The Expo location stub places the rider at El Capitolio.
const origin = { latitude: 23.1352, longitude: -82.3597 };

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/suggest_cross_streets', () =>
    json(['Reina', 'Carlos III', 'Zanja'].map(cross_street => ({ cross_street }))),
  );
});

describe('distance in the rider address search', () => {
  it.each([
    ['Infanta e/', 'Infanta e/ Reina'],
    ['Infanta e/ Reina y', 'Infanta e/ Reina y Carlos III'],
  ])('omits distance while completing "%s" without a point', async (query, completion) => {
    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true });
    await typeInto(getField('Buscar dirección...'), query);
    await waitFor(() => getByText(completion));
    expect(screenText()).not.toMatch(/\d+(?:\.\d+)? (?:m|km)\b/);
  });

  it.each([
    [origin.latitude, '0 m'],
    [origin.latitude + 0.001, '111 m'],
  ] as const)('keeps a measured distance from latitude %s', async (latitude, distance) => {
    await renderScreen(AddressSearchInput, {
      onSelect: vi.fn(),
      autoExpand: true,
      savedLocations: [{ label: 'Museo', address: 'Museo de prueba', ...origin, latitude }],
    });
    await typeInto(getField('Buscar dirección...'), 'Museo');
    await waitFor(() => getByText('Museo de prueba'));
    expect(getByText(distance)).toBeTruthy();
  });
});
