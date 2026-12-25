// ============================================================
// The booking with answers that arrive after the rider went on (TG-8): the address of a pin that was
// dragged, and the route to another destination.
// ============================================================
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { finishStyle, layOut, mapStandIn, project, resetMapStandIn } from './mapStandIn';

vi.mock('@/lib/mapbox', async (original) => (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));
type LL = { lat: number; lng: number };
const net = vi.hoisted(() => ({ hold: null as null | Promise<void>, geocode: null as null | (() => Promise<string>), down: false, asked: 0 }));
vi.mock('@tricigo/utils', async (original) => {
  const route = async (points: LL[]) => {
    net.asked += 1;
    if (net.down) return null;
    await net.hold;
    return { coordinates: points.map((p) => [p.lat, p.lng]), distance_m: 3000, duration_s: 600 };
  };
  return {
    ...(await original<typeof import('@tricigo/utils')>()),
    fetchRoute: (a: LL, b: LL) => route([a, b]), fetchMultiStopRoute: route,
    reverseGeocode: async () => (net.geocode ? net.geocode() : 'Calle 23 e/ L y M, Vedado'),
  };
});
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null };
const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL = { latitude: 23.1428, longitude: -82.3829 };
const MIRAMAR = { latitude: 23.1180, longitude: -82.4270 };
const SIZE = { width: 390, height: 844 };
let backend: FakeSupabase;
beforeEach(async () => {
  resetMapStandIn();
  Object.assign(net, { hold: null, geocode: null, down: false, asked: 0 });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/find_nearby_vehicles', () => json([]));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await AsyncStorage.setItem('@tricigo/drag_hint_seen', '1');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER as never);
  const draft = useRideStore.getState().draft;
  useRideStore.setState({ flowStep: 'selecting', draft: { ...draft, pickup: { address: 'El Capitolio', location: PICKUP }, dropoff: { address: 'Hotel Nacional', location: HOTEL } } } as never);
});
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
async function open() {
  await renderScreen(HomeScreen);
  await waitFor(() => { if (!byId('address-bar') || !byId('booking-sheet')) throw new Error('no booking'); }, 5000);
  await finishStyle();
  const screen = byId('booking-sheet').parentElement!;
  await layOut(screen, { ...SIZE, x: 0, y: 0 });
  await layOut(byId('address-bar'), { width: 366, height: 139, x: 12, y: 36 });
  await layOut(byId('booking-sheet'), { width: 390, height: 374, x: 0, y: 470 });
}
const settle = (ms = 50) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const drawnRoute = () => {
  const el = document.querySelector<HTMLElement>('[data-source="route"]');
  return el ? (JSON.parse(el.dataset.shape!) as { geometry: { coordinates: number[][] } }).geometry.coordinates : null;
};
const at = (p: { latitude: number; longitude: number }) => {
  const { x, y } = project([p.longitude, p.latitude], SIZE);
  return { x: Math.round(x), y: Math.round(y), inTheFreeBand: x >= 0 && x <= 390 && y >= 175 && y <= 470 };
};

describe('the booking', () => {
  it('another destination: the map frames it once its route answered', async () => {
    await open();
    await waitFor(() => expect(drawnRoute()).toEqual([[PICKUP.longitude, PICKUP.latitude], [HOTEL.longitude, HOTEL.latitude]]), 3000);
    expect(at(HOTEL).inTheFreeBand).toBe(true);
    let answer = () => undefined as void;
    net.hold = new Promise((r) => { answer = r; });
    // What choosing an address in the search does.
    await act(async () => { useRideStore.getState().setDropoff('Miramar', MIRAMAR); });
    await settle();
    await act(async () => { answer(); });
    await waitFor(() => expect(drawnRoute()).toEqual([[PICKUP.longitude, PICKUP.latitude], [MIRAMAR.longitude, MIRAMAR.latitude]]), 3000);
    await settle(300);
    expect({ pickup: at(PICKUP).inTheFreeBand, destination: at(MIRAMAR) }).toEqual({ pickup: true, destination: expect.objectContaining({ inTheFreeBand: true }) });
  }, 30_000);

  it('the pin was dragged and the ends swapped before its address came: each end keeps its own address', async () => {
    await open();
    let answer = (_: string) => undefined as void;
    net.geocode = () => new Promise((r) => { answer = r; });
    await waitFor(() => expect(mapStandIn.drag['dropoff-draggable']).toBeTypeOf('function'), 3000);
    await act(async () => { mapStandIn.drag['dropoff-draggable']!({ geometry: { coordinates: [MIRAMAR.longitude, MIRAMAR.latitude] } }); });
    await press(getButton(tr('ride.swap_locations_a11y', { ns: 'rider' })));
    await act(async () => { answer('Avenida 5ta e/ 40 y 42, Miramar'); });
    await settle();
    const { pickup, dropoff } = useRideStore.getState().draft;
    expect({ pickup, dropoff }).toMatchObject({
      pickup: { location: MIRAMAR, address: 'Avenida 5ta e/ 40 y 42, Miramar' }, dropoff: { location: PICKUP, address: 'El Capitolio' },
    });
  }, 30_000);

  it('the pin was dragged and another destination chosen before its address came', async () => {
    await open();
    let answer = (_: string) => undefined as void;
    net.geocode = () => new Promise((r) => { answer = r; });
    await waitFor(() => expect(mapStandIn.drag['dropoff-draggable']).toBeTypeOf('function'), 3000);
    await act(async () => { mapStandIn.drag['dropoff-draggable']!({ geometry: { coordinates: [MIRAMAR.longitude, MIRAMAR.latitude] } }); });
    await act(async () => { useRideStore.getState().setDropoff('Hotel Nacional', HOTEL); });
    await act(async () => { answer('Avenida 5ta e/ 40 y 42, Miramar'); });
    await settle();
    expect(useRideStore.getState().draft.dropoff).toMatchObject({ location: HOTEL, address: 'Hotel Nacional' });
  }, 30_000);
});
