// ============================================================
// The bar with the rider's rides, over every home screen. Seen on the emulator (P7): with two rides,
// "Viaje para mí" and "Pedir otro viaje" were under the clock, on a light strip in the dark theme.
// The bar takes the space of the clock, and what is under it does not leave that space again.
// ============================================================
import { act } from 'react';
import { Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { initOfflineQueue, setOnlineStatus, type QueuedMutation } from '@tricigo/api';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import { contrast, sameColour } from './colour';
import HomeScreen from '../../../app/(tabs)/index';

// The pin picker draws nothing without the map library.
vi.mock('@/lib/mapbox', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getMapboxGL: () => new Proxy({}, { get: () => () => null }),
  ensureMapboxToken: () => undefined,
}));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('@/hooks/useWeather', () => ({ useWeather: () => ({ data: undefined }) }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
  role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const rides = ['own', 'guest'].map((who, i) => ({
  id: `3333333${i}-3333-4333-8333-333333333333`, customer_id: RIDER.id, status: 'driver_en_route', driver_id: 'd',
  requester_rides_along: who === 'own', dropoff_address: who === 'own' ? 'Hotel Nacional' : 'Parque Central',
  created_at: '2026-12-23T12:00:00Z', updated_at: '2026-12-23T12:00:00Z',
}));
const CLOCK = 24;
const label = (key: string) => tr(`guest_ride.${key}`, { ns: 'rider' });
const byTestId = (id: string) => {
  const found = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!found) throw new Error(`missing ${id}`);
  return found;
};
const paddingTop = (el: Element) => parseFloat(getComputedStyle(el).paddingTop);

const initialMode = themeStore.getState().mode;
let backend: FakeSupabase;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  setSafeAreaInsets({ top: CLOCK });
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});
afterEach(() => {
  setOnlineStatus(true);
  setThemeMode(initialMode);
});

/** The rider with these rides, on the home. */
async function openHome(count: 1 | 2, shown = 'home-scroll') {
  useRideStore.setState({ guestRidesEnabled: true });
  useRideStore.getState().replaceActiveRides(Object.fromEntries(rides.slice(0, count).map((ride) => [ride.id, ride])) as never);
  // The home, not one of the rides: the bar is what takes the rider to them.
  useRideStore.setState({ flowStep: 'idle' });
  await renderScreen(HomeScreen);
  await waitFor(() => byTestId(shown));
}

describe.each(['light', 'dark'] as const)('the bar of rides in the %s theme', (mode) => {
  const palette = mode === 'dark' ? cubanDark : cubanLight;

  it('is under the clock, on the paper of the theme, and readable', async () => {
    setThemeMode(mode);
    await openHome(2);
    const bar = byTestId('ride-choices');
    expect(paddingTop(bar)).toBeGreaterThanOrEqual(CLOCK);
    expect(sameColour(getComputedStyle(bar).backgroundColor, palette.bg.paper)).toBe(true);
    for (const text of [label('own_ride'), label('guest_ride'), 'Hotel Nacional', 'Parque Central']) {
      const drawn = getByText(text);
      const card = getComputedStyle(drawn.closest('[role="button"]')!);
      expect(contrast(getComputedStyle(drawn).color, card.backgroundColor), text).toBeGreaterThanOrEqual(4.5);
      expect(parseFloat(card.minHeight), text).toBeGreaterThanOrEqual(44);
    }
  });

  it('offers another ride with the same look', async () => {
    setThemeMode(mode);
    await openHome(1);
    const another = getByText(label('book_another'));
    const card = getComputedStyle(another.closest('[role="button"]')!);
    expect(contrast(getComputedStyle(another).color, card.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(parseFloat(card.minHeight)).toBeGreaterThanOrEqual(44);
  });
});

it('takes the space of the clock from the screen under it, and gives it back', async () => {
  await openHome(2);
  const content = byTestId('home-scroll').firstElementChild!;
  expect(paddingTop(content)).toBeLessThan(CLOCK);
  await act(async () => { useRideStore.getState().replaceActiveRides({}); useRideStore.setState({ flowStep: 'idle' }); });
  await waitFor(() => expect(document.querySelector('[data-testid="ride-choices"]')).toBeNull());
  expect(paddingTop(byTestId('home-scroll').firstElementChild!)).toBeGreaterThanOrEqual(CLOCK);
});

it('takes it from the home that is still loading too', async () => {
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => new Promise<Response>(() => undefined));
  await openHome(2, 'home-loading');
  expect(paddingTop(byTestId('home-loading'))).toBeLessThan(CLOCK);
  await act(async () => { useRideStore.getState().replaceActiveRides({}); useRideStore.setState({ flowStep: 'idle' }); });
  expect(paddingTop(byTestId('home-loading'))).toBeGreaterThanOrEqual(CLOCK);
});

it('leaves no space for the clock while the offline notice is over it', async () => {
  setOnlineStatus(false);
  await openHome(2);
  expect(paddingTop(byTestId('ride-choices'))).toBeLessThan(CLOCK);
});

it.each([
  ['changes wait to be sent', { retries: 1, nextAttemptAt: Date.now() + 600_000 }],
  ['it says that something could not be sent', { retries: 3, failedAt: Date.now() }],
])('leaves no space for the clock while a notice is over it: %s, with connection', async (_what, state) => {
  const stored = (rows: QueuedMutation[]) => act(async () => {
    await AsyncStorage.setItem('@tricigo/offline-queue', JSON.stringify(rows));
    await initOfflineQueue(AsyncStorage);
  });
  await stored([{ id: 'q', action: 'work.of.the.phone', timestamp: Date.now(), params: [], ...state }]);
  try {
    await openHome(2);
    expect(paddingTop(byTestId('ride-choices'))).toBeLessThan(CLOCK);
  } finally {
    await AsyncStorage.clear();
    await stored([]);
  }
  await waitFor(() => expect(paddingTop(byTestId('ride-choices'))).toBeGreaterThanOrEqual(CLOCK));
});

it('takes it from the ride on screen too', async () => {
  await openHome(2);
  await press(getButton(new RegExp(label('guest_ride'))));
  await waitFor(() => expect(document.querySelector('[data-testid="home-scroll"]')).toBeNull());
  const ride = () => paddingTop(byTestId('safe-area-view'));
  expect(ride()).toBeLessThan(CLOCK);
  // A ride of their own, alone, has no bar over it.
  await act(async () => {
    useRideStore.setState({ guestRidesEnabled: false });
    useRideStore.getState().replaceActiveRides({ [rides[0]!.id]: rides[0] } as never);
  });
  await waitFor(() => expect(document.querySelector('[data-testid="ride-choices"]')).toBeNull());
  expect(ride()).toBeGreaterThanOrEqual(CLOCK);
});

it('takes it from the booking of another ride too', async () => {
  await openHome(1);
  await press(getButton(label('book_another')));
  /** The panel to search an address, the first thing of the booking. */
  const panel = () => {
    let el: HTMLElement | null = getByText('Elegir en el mapa');
    while (el && getComputedStyle(el).zIndex !== '20') el = el.parentElement;
    return paddingTop(el!);
  };
  await waitFor(() => panel());
  expect(panel()).toBeLessThan(CLOCK);
  await act(async () => { useRideStore.getState().replaceActiveRides({}); });
  await waitFor(() => expect(document.querySelector('[data-testid="ride-choices"]')).toBeNull());
  expect(panel()).toBeGreaterThanOrEqual(CLOCK);
});

it('takes the space of the clock from the pin picker too', async () => {
  const pickerTop = () => parseFloat(getComputedStyle(byTestId('picker-address')).top);
  await openHome(1);
  await press(getButton(label('book_another')));
  await press(await waitFor(() => getByText('Elegir en el mapa')));
  await waitFor(() => byTestId('picker-address'));
  expect(byTestId('ride-choices')).toBeDefined();
  expect(pickerTop()).toBeLessThan(CLOCK);
  // Without the bar, the picker leaves the space itself.
  await act(async () => { useRideStore.getState().replaceActiveRides({}); });
  await waitFor(() => expect(document.querySelector('[data-testid="ride-choices"]')).toBeNull());
  expect(pickerTop()).toBeGreaterThanOrEqual(CLOCK);
});

it('marks the ride on screen with more than its colour, and changes it with a tap', async () => {
  await openHome(2);
  const own = () => getButton(new RegExp(label('own_ride')));
  const guest = () => getButton(new RegExp(label('guest_ride')));
  await press(guest());
  expect(useRideStore.getState().selectedRideId).toBe(rides[1]!.id);
  expect([own(), guest()].map((card) => card.getAttribute('aria-selected'))).toEqual(['false', 'true']);
  expect(Number(getComputedStyle(getByText(label('guest_ride'))).fontWeight)).toBeGreaterThan(Number(getComputedStyle(getByText(label('own_ride'))).fontWeight));
});

it.each([[1, false], [2, true]])('with the text at %i00 %, one ride per line: %s', async (fontScale, whole) => {
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 740, scale: 2, fontScale });
  await openHome(2);
  const basis = getComputedStyle(getButton(new RegExp(label('own_ride')))).flexBasis;
  expect(basis === '100%').toBe(whole);
  vi.restoreAllMocks();
});
