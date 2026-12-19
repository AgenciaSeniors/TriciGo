import { expect, it, vi } from 'vitest';
import { getByText, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { ALL_PRESETS, type GeoPoint } from '@tricigo/utils';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { presetAddress } from '@/lib/presetAddress';

async function openSearch(near: GeoPoint | null) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json([]));
  const onSelect = vi.fn();
  await renderScreen(AddressSearchInput, {
    onSelect, near, autoExpand: true, savedLocations: [], recentAddresses: [],
  });
  return onSelect;
}

it('offers the two Santiago landmarks nearest first and selects the matching pin', async () => {
  const hotel = ALL_PRESETS.find(p => p.label === 'Hotel Casa Granda')!;
  const onSelect = await openSearch(hotel);
  const text = screenText();
  expect(text).toContain(hotel.label);
  expect(text).toContain('Parque Céspedes');
  expect(text.indexOf(hotel.label)).toBeLessThan(text.indexOf('Parque Céspedes'));
  expect(text).not.toContain('Capitolio');
  await press(getByText(hotel.label));
  expect(onSelect).toHaveBeenCalledWith(presetAddress(hotel), {
    latitude: hotel.latitude, longitude: hotel.longitude,
  });
});

it.each([null, { latitude: NaN, longitude: -82.36 }])('omits suggestions without a usable origin: %j', async near => {
  await openSearch(near);
  for (const preset of ALL_PRESETS) expect(screenText()).not.toContain(preset.label);
});

it('includes a preset just inside the 60 km radius', async () => {
  // Synthetic test positions approximately 59 and 61 km south of the same pin.
  const pin = ALL_PRESETS.find(p => p.label === 'Plaza del Carmen')!;
  await openSearch({ latitude: pin.latitude - 0.53, longitude: pin.longitude });
  expect(screenText()).toContain(pin.label);
});

it('does not extend the radius to fill an otherwise empty list', async () => {
  const pin = ALL_PRESETS.find(p => p.label === 'Plaza del Carmen')!;
  await openSearch({ latitude: pin.latitude - 0.55, longitude: pin.longitude });
  expect(screenText()).not.toContain(pin.label);
});
