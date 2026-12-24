// Every map of the web shows its credit (TG-8). Mapbox and OpenStreetMap ask for it, and the map of the
// saved places and the one that chooses a stop had none.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanupScreens, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
// The route of the ride is on its way: this is about the map under it.
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: () => new Promise(() => undefined),
  fetchMultiStopRoute: () => new Promise(() => undefined),
}));

import BookingMap from '@/app/book/BookingMap';
import SavedLocationsMap from '@/app/profile/saved-locations/SavedLocationsMap';
import { StopPickerMap } from '@/app/track/[id]/StopPickerMap';
import TrackingMap from '@/app/track/TrackingMap';
import { setThemePreference } from '@/lib/webTheme';
import { finishStyle, resetMapbox } from './support/fakeMapbox';
import { stubVehicleImages } from './support/vehicleImages';

const noop = () => undefined;
const MAPS = {
  booking: () => (
    <BookingMap
      pickup={null} dropoff={null} userLocation={null} selectionStep="pickup" pickupAddress={null} dropoffAddress={null}
      centerAddress={null} centerAddressLoading={false} flyToTarget={null} routeCoords={null} routeLoading={false}
      locationLoading={false} locationError={null}
      onSetPickup={noop} onSetDropoff={noop} onRequestLocation={noop} onConfirmLocation={noop}
    />
  ),
  ride: () => <TrackingMap pickupLat={23.13} pickupLng={-82.38} dropoffLat={23.13} dropoffLng={-82.36} />,
  'saved places': () => <SavedLocationsMap locations={[]} />,
  'stop picker': () => <StopPickerMap center={{ latitude: 23.13, longitude: -82.38 }} onConfirm={noop} onClose={noop} />,
};

beforeEach(() => {
  resetMapbox();
  stubVehicleImages();
  setThemePreference('light');
});
afterEach(async () => {
  await cleanupScreens();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setThemePreference('system');
});

it.each(Object.entries(MAPS))('the map of the %s shows its credit once, folded in the corner, with its name', async (_name, Shown) => {
  await renderScreen(Shown);
  await finishStyle();
  const credits = [...document.querySelectorAll('.mapboxgl-ctrl-attrib')];
  expect(credits).toHaveLength(1);
  // map.css keeps this corner over what covers the map (mapBrandGuard.test.ts).
  expect(credits[0]!.closest('.map-frame .mapboxgl-ctrl-bottom-right')).not.toBeNull();
  expect(credits[0]!.classList.contains('mapboxgl-compact')).toBe(true);
  expect(credits[0]!.querySelector('button')!.getAttribute('aria-label')).toBe(tr('map.credits', { ns: 'web' }));
});
