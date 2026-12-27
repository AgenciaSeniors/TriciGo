// ============================================================
// The pin picker with a GPS that answers late, or never (TG-8): the map stays where the rider left it.
// ============================================================
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { act } from 'react';
import Toast from 'react-native-toast-message';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { finishStyle, mapStandIn, moveCamera, resetMapStandIn, touchMap } from './mapStandIn';

vi.mock('@/lib/mapbox', async (original) => (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  reverseGeocode: async () => 'Calle 23 e/ L y M, Vedado',
  reverseGeocodeStructured: async () => ({ street: 'Calle 23 e/ L y M', municipality: 'Plaza', province: 'La Habana', source: 'cross_streets' }),
}));
import { ConfirmLocationScreen } from '@/components/ConfirmLocationScreen';
import { useRideStore } from '@/stores/ride.store';

const WORK: [number, number] = [-82.3829, 23.1428];
const HERE = { latitude: 23.0540, longitude: -82.3450 };
const fix = { coords: { ...HERE, altitude: null, accuracy: 10, altitudeAccuracy: null, heading: null, speed: null }, timestamp: 0 };
let answer: (v: unknown) => void;
beforeEach(async () => {
  resetMapStandIn();
  useRideStore.getState().forgetLatestPosition();
  await AsyncStorage.clear();
  const late = new Promise((r) => { answer = r; });
  vi.spyOn(Location, 'getLastKnownPositionAsync').mockResolvedValue(null);
  vi.spyOn(Location, 'getCurrentPositionAsync').mockReturnValue(late as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
const open = (props = {}) => renderScreen(ConfirmLocationScreen, { mode: 'dropoff', onConfirm: vi.fn(), onClose: vi.fn(), ...props } as never);
/** Where the last camera that was mounted opens the map. */
const mountedAt = () => (mapStandIn.cameras.at(-1)!.defaultSettings as { centerCoordinate: [number, number] }).centerCoordinate;

describe('the picker', () => {
  it('the phone finds the rider after they moved the map: the map stays where they left it', async () => {
    await open();
    await finishStyle();
    mapStandIn.center = WORK;
    await moveCamera({ zoom: 17, center: WORK });
    const before = mountedAt();
    await act(async () => { answer(fix); await new Promise((r) => setTimeout(r, 20)); });
    // A new key mounts another Camera, and it opens the map at its defaultSettings (BUG-282).
    expect({ before, after: mountedAt() }).toEqual({ before, after: before });
  });

  it('"Centrar en mi ubicación" that answers after the rider moved the map does not take it away', async () => {
    await open({ initialLocation: { latitude: 23.1352, longitude: -82.3597 } });
    await finishStyle();
    await press(getButton(tr('ride.center_on_me', { ns: 'rider' })));
    await touchMap();
    mapStandIn.center = WORK;
    await moveCamera({ zoom: 17, center: WORK });
    await act(async () => { answer(fix); await new Promise((r) => setTimeout(r, 20)); });
    expect(mapStandIn.setCamera).toEqual([]);
  });

  it('a GPS that never answers: it says so, and the button can be tapped again', async () => {
    vi.useFakeTimers();
    await open({ initialLocation: { latitude: 23.1352, longitude: -82.3597 } });
    await finishStyle();
    await press(getButton(tr('ride.center_on_me', { ns: 'rider' })));
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
    expect(isDisabled(getButton(tr('ride.center_on_me', { ns: 'rider' })))).toBe(false);
    // The map did not move, and without a word it looked as if that was where the rider is.
    expect(vi.mocked(Toast.show).mock.calls.map(([toast]) => toast.text1)).toEqual([tr('ride.location_error', { ns: 'rider' })]);
  });
});
