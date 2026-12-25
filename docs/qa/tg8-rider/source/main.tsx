// The rider's screens with a ride in them, one state per page: ?state=trip&theme=dark
// ?state=ask3 is the booking with three stops, and ?state=pick1 the pickup "Solicitar" asks about (TG-355).
// ?company={"per_ride_cap_trc":1000} is a rider who works for one, &payer=1 has it chosen, and &show= brings a
// text of the booking list into view (TG-486).
import { createElement, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import tailwind from 'virtual:tailwind';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { i18n, initI18n } from '@tricigo/i18n';
import { rideService } from '@tricigo/api';
import { darkColors } from '@tricigo/theme';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { FAKE_SUPABASE_KEY, FAKE_SUPABASE_URL } from '@tricigo/screen-test/network';
import { liveMaps } from './mapbox-native';
import { scene } from './stand-ins/scene';
import { BOOKING_STOPS, NEARBY, SERVICES, TRAIL, rideOf, sceneOf, STOPS, SELF, type State } from './states';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import { RideActiveView } from '@/components/RideActiveView';
import { ConfirmLocationScreen } from '@/components/ConfirmLocationScreen';
import HomeScreen from 'screen:(tabs)/index.tsx';
import RideDetailScreen from 'screen:ride/[id].tsx';

const params = new URLSearchParams(location.search);
const [, state, stops] = /^([a-z]+)(\d?)$/.exec(params.get('state') ?? 'trip') as unknown as [string, State, string];
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';

// The street under a pin is asked for with a plain fetch, not through the client. Only that
// screen: anywhere else the same settings send the price of the trip to a server that is not there.
const page = globalThis as never as { __env: Record<string, string>; process?: unknown };
Object.assign(page.__env, { EXPO_PUBLIC_SUPABASE_URL: FAKE_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY: FAKE_SUPABASE_KEY });
if (state === 'pick') page.process ??= { env: page.__env };
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(FAKE_SUPABASE_URL)) return realFetch(input, init);
  return json(url.endsWith('/get_nearest_cross_streets') ? [{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana', province: 'La Habana' }] : []);
};

if (state === 'arrived') {
  // The card of the arrival leaves by itself after five seconds: here it waits for its picture.
  const later = window.setTimeout.bind(window);
  window.setTimeout = ((run: () => void, ms?: number) => (ms === 5000 ? 0 : later(run, ms))) as typeof window.setTimeout;
}

const style = document.createElement('style');
style.textContent = tailwind;

async function start() {
  if (!i18n.isInitialized) initI18n('es');
  document.documentElement.classList.toggle('dark', theme === 'dark');
  themeStore.setState({ resolvedScheme: theme } as never);
  setSafeAreaInsets({ top: 28, bottom: 24 });
  (window as never as { __self: unknown }).__self = SELF;

  // ?ride={"driver_gps_status":"unavailable"} looks at a ride with something else going on.
  const other = JSON.parse(params.get('ride') ?? '{}');
  const ride = { ...rideOf(state), ...other };
  scene.now = sceneOf(state);
  // Between other ends there is no route here: a straight line.
  if (other.pickup_location) scene.now.trip = [ride.pickup_location, ...BOOKING_STOPS.slice(0, Number(stops)).map((s) => s.location), ride.dropoff_location];
  // Where each end of the booking is drawn can be measured from the outside.
  Object.assign(window, { __maps: () => liveMaps, __draft: () => useRideStore.getState().draft });
  const rider = { id: ride.customer_id, phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null };
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json(STOPS));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? SERVICES.filter((s) => s.slug === slug) : SERVICES);
  });
  const company = params.has('company') && {
    id: '55555555-5555-4555-8555-555555555551', name: 'Hostal Vista', status: 'approved', per_ride_cap_trc: 0, monthly_budget_trc: 0, current_month_spent: 0,
    allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null, ...JSON.parse(params.get('company') || '{}'),
  };
  if (company) {
    backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, [{ corporate_account_id: company.id, corporate_accounts: company }]));
    // Only its administrators may read what it has.
    backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json({ code: '42501', message: 'not an admin of the company' }, { status: 403 }));
  }
  backend.onPath('/rest/v1/ride_location_events', () => json(TRAIL));
  backend.onPath('/rest/v1/rpc/find_nearby_vehicles', () => json(NEARBY));
  (rideService as never as Record<string, unknown>).subscribeToWaypoints = () => ({ unsubscribe: () => undefined });
  useAuthStore.getState().setUser(rider as never);
  await backend.signIn(rider as never);
  setSearchParams({ id: ride.id });

  let screen: ReactNode;
  if (state === 'pick') {
    const question = stops ? { seeded: true, confirmPrompt: true, confirmHint: 'old_pickup', initialAddress: ride.pickup_address } : {};
    screen = createElement(ConfirmLocationScreen, { mode: 'pickup', initialLocation: ride.pickup_location, onConfirm: () => undefined, onClose: () => undefined, ...question } as never);
  } else if (state === 'detail') {
    screen = createElement(RideDetailScreen);
  } else if (state === 'ask') {
    // The distance of the trip, not the hint about moving a pin that takes its place the first time.
    await AsyncStorage.setItem('@tricigo/drag_hint_seen', '1');
    await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
    await AsyncStorage.setItem(`@tricigo/last_service:${rider.id}`, 'triciclo_basico');
    const { draft } = useRideStore.getState();
    useRideStore.setState({
      flowStep: 'selecting',
      draft: { ...draft, pickup: { address: ride.pickup_address, location: ride.pickup_location }, dropoff: { address: ride.dropoff_address, location: ride.dropoff_location }, waypoints: BOOKING_STOPS.slice(0, Number(stops)) },
    } as never);
    if (company && params.has('payer')) useRideStore.getState().setCorporateAccount({ id: company.id, name: company.name });
    screen = createElement(HomeScreen);
  } else if (state === 'search') {
    await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
    useRideStore.setState({ activeRide: { ...ride, created_at: new Date().toISOString() }, flowStep: 'searching' } as never);
    screen = createElement(HomeScreen);
  } else {
    useRideStore.getState().setActiveRide(ride as never);
    useRideStore.getState().setRideWithDriver({ ...ride, driver_name: 'Yoel M.', driver_rating: 4.9, vehicle_type: ride.service_type.startsWith('moto') ? 'moto' : 'triciclo', vehicle_make: 'Triciclo', vehicle_model: 'Eléctrico', vehicle_color: 'Rojo', vehicle_plate: 'QA-0141', driver_phone: '+5350000002', driver_total_rides: 214 } as never);
    useRideStore.getState().setFlowStep('active' as never);
    screen = createElement(RideActiveView);
  }
  document.head.appendChild(style);
  createRoot(document.getElementById('phone')!).render(createElement(Page, null, screen));
}

function Page({ children }: { children?: ReactNode }) {
  const [shown] = useState(children);
  useEffect(() => {
    // The capture waits for this: the maps have drawn every tile, nothing moves and the texts are there.
    (window as never as { __why: unknown }).__why = () => [...liveMaps].map((m) => ({ tiles: m.areTilesLoaded(), loaded: m.loaded(), moving: m.isMoving(), style: m.isStyleLoaded() }));
    const timer = setInterval(() => {
      const maps = [...liveMaps];
      if (maps.length === 0 || !maps.every((m) => m.areTilesLoaded() && !m.isMoving())) return;
      // The address of the pin is asked for once the map has stopped.
      if (state === 'pick' && !document.body.textContent?.includes('Dragones')) return;
      clearInterval(timer);
      setTimeout(() => {
        const show = (params.get('show') ?? '').split('|').filter(Boolean);
        const target = show.map((text) => [...document.querySelectorAll('div, span')].find((e) => e.childElementCount === 0 && e.textContent === text)).find(Boolean);
        target?.scrollIntoView({ block: 'start' });
        setTimeout(() => { document.documentElement.dataset.ready = 'yes'; }, 300);
      }, 2500);
    }, 200);
    return () => clearInterval(timer);
  }, []);
  return createElement('div', { style: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', backgroundColor: theme === 'dark' ? darkColors.background.primary : '#FFFFFF' } }, shown);
}

void start();
