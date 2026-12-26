// ============================================================
// The Mapbox logo and the attribution on the driver's maps (TG-8).
//
// Mapbox's terms want both on every map that uses its styles, in view: over the sheet of the trip as
// it is now, over the one of the home, and in the card of a finished ride. RideMapView runs for real
// over support/fakeMapbox. What the home measures is in homeMapOrnaments.
// ============================================================

import { act, useState } from 'react';
import { Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_MARGIN } from '@tricigo/utils';
import { useDriverRideStore } from '@/stores/ride.store';
import { useTripSheetStore } from '@/stores/tripSheet.store';
import { RideMapView } from '@/components/RideMapView';
import { fakeMap } from './support/fakeMapbox';

vi.mock('@/lib/nativeMapbox', async () => ({
  loadNativeMapbox: (await import('./support/fakeMapbox')).loadFakeMapbox,
}));
vi.mock('@/hooks/useMapboxReady', () => ({ useMapboxReady: () => ({ ready: true, error: null, retry: vi.fn() }) }));

const PHONE = 800;
const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };

let setProps: (props: Record<string, unknown>) => Promise<void>;
async function renderMap(initial: Record<string, unknown>) {
  let set: (props: Record<string, unknown>) => void = () => undefined;
  await renderScreen(() => {
    const [props, setState] = useState(initial);
    set = setState;
    return <RideMapView height={PHONE} driverLocation={CAPITOLIO} {...props} />;
  });
  await advance(100);
  setProps = (props) => act(async () => set({ ...initial, ...props }));
}

/** Both are on, in one row at the bottom left, `bottom` points up. */
function expectOrnamentsAt(bottom: number) {
  const { logoEnabled, attributionEnabled, logoPosition, attributionPosition } = fakeMap.props as unknown as {
    logoEnabled: boolean; attributionEnabled: boolean; logoPosition: { bottom: number; left: number }; attributionPosition: { bottom: number; left: number };
  };
  expect({ logoEnabled, attributionEnabled }).toEqual({ logoEnabled: true, attributionEnabled: true });
  expect(logoPosition).toEqual({ bottom, left: MAP_ORNAMENT_MARGIN });
  expect(attributionPosition.bottom).toBe(bottom);
  expect(attributionPosition.left).toBeGreaterThanOrEqual(logoPosition.left + 85);
}

beforeEach(() => {
  vi.useFakeTimers();
  fakeMap.reset();
  process.env.EXPO_PUBLIC_MAPBOX_TOKEN = 'pk.test';
  setSafeAreaInsets({ top: 24, bottom: 0 });
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: PHONE, scale: 2, fontScale: 1 });
  useDriverRideStore.setState({ activeTrip: null } as never);
  useTripSheetStore.setState({ rideId: null, sheet: 'trip', place: null });
});
afterEach(() => {
  setSafeAreaInsets({ top: 0, bottom: 0 });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('the card of a finished ride has both in its corner', async () => {
  await renderMap({ height: 180 });
  expectOrnamentsAt(MAP_ORNAMENT_MARGIN);
});

describe('the home', () => {
  it('they are over its sheet, wherever it is, and under the header', async () => {
    await renderMap({ recenterBottom: 376, ornamentCovers: { mapHeight: PHONE, top: 82, bottom: 395 } });
    expectOrnamentsAt(395 + MAP_ORNAMENT_MARGIN);
    await setProps({ recenterBottom: 376, ornamentCovers: { mapHeight: PHONE, top: 82, bottom: 210 } });
    expectOrnamentsAt(210 + MAP_ORNAMENT_MARGIN);
  });
});

describe('a trip', () => {
  const trip = (status: string) => ({ id: 'ride-1', status }) as never;

  it('they follow its sheet, as "Recentrar" does', async () => {
    useDriverRideStore.setState({ activeTrip: trip('in_progress') });
    useTripSheetStore.getState().setPlace('ride-1', { px: 260 });
    await renderMap({ rideStatus: 'in_progress', followMode: false });
    expectOrnamentsAt(260 + MAP_ORNAMENT_MARGIN);
    await act(async () => useTripSheetStore.getState().setPlace('ride-1', { px: 504 }));
    expectOrnamentsAt(504 + MAP_ORNAMENT_MARGIN);
    await fakeMap.loads();
    expect(getButton(tr('map.recenter', { ns: 'driver' })).style.bottom).toBe('516px');
  });

  it('the sheet at its tallest leaves them their row under the header', async () => {
    useDriverRideStore.setState({ activeTrip: trip('in_progress') });
    // Up to 96 points under the header (tripSheetMapTopInset).
    useTripSheetStore.getState().setPlace('ride-1', { px: PHONE - 24 - 60 - 96 });
    await renderMap({ rideStatus: 'in_progress' });
    const { bottom } = (fakeMap.props as unknown as { logoPosition: { bottom: number } }).logoPosition;
    expect(PHONE - bottom - MAP_ORNAMENT_HEIGHT).toBeGreaterThanOrEqual(24 + 60);
  });

  it('the summary takes the place of the sheet: what the sheet measured is not used for it', async () => {
    useDriverRideStore.setState({ activeTrip: trip('completed') });
    useTripSheetStore.getState().setPlace('ride-1', { px: 620 }, 'trip');
    await renderMap({ rideStatus: 'completed' });
    expect((fakeMap.props as unknown as { logoPosition: { bottom: number } }).logoPosition.bottom).toBeLessThan(620);
    await act(async () => useTripSheetStore.getState().setPlace('ride-1', { px: 540 }, 'complete'));
    expectOrnamentsAt(540 + MAP_ORNAMENT_MARGIN);
  });
});
