// ============================================================
// Booking with a stop across the bay whose cost the server does not answer (TG-89, review of #2128,
// R2): the reason was always in Spanish, also with the app in English or Portuguese. And the one of
// a lost connection, now in the rider's language too, still goes away when it is back.
// ============================================================
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useRideActions } from '@/hooks/useRide';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

const online = vi.hoisted(() => ({ value: true }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => online.value }));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null };
const TRICICLO = { id: '22222222-2222-4222-8222-222222222222', slug: 'triciclo_basico', name_es: 'Triciclo', is_active: true, base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4 };
let backend: FakeSupabase;

beforeEach(async () => {
  online.value = true;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO] : []));
  backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => json({ message: 'down' }, { status: 503 }));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});
afterEach(async () => { await act(async () => { await i18n.changeLanguage('es'); }); });

it.each([
  ['es', 'No pudimos calcular cuánto cuesta la parada. Inténtalo de nuevo.'],
  ['en', 'We could not work out what the stop costs. Try again.'],
  ['pt', 'Não conseguimos calcular quanto custa a parada. Tente de novo.'],
])('says in %s that the stop has no price', async (language, text) => {
  await act(async () => { await i18n.changeLanguage(language); });
  const store = useRideStore.getState();
  store.setPickup('Catedral', { latitude: 23.14118, longitude: -82.35193 });
  store.setDropoff('Capitolio', { latitude: 23.1352, longitude: -82.3597 });
  store.setServiceType('triciclo_basico');
  store.addWaypoint();
  store.updateWaypoint(0, 'El Morro', { latitude: 23.15072, longitude: -82.35621 });
  let actions!: ReturnType<typeof useRideActions>;
  await renderScreen(() => { actions = useRideActions(); return null; });
  await act(async () => { await actions.requestEstimate(); });
  await waitFor(() => expect(useRideStore.getState().error).toBe(text));
});

it.each([['en', 'Connection error. Check your network.'], ['es', 'Sin conexión a internet. Verifica tu red e intenta de nuevo.']])('takes the %s notice of a lost connection away when it is back', async (language, text) => {
  await act(async () => { await i18n.changeLanguage(language); });
  useRideStore.getState().setError(text);
  await renderScreen(HomeScreen);
  await waitFor(() => expect(useRideStore.getState().error).toBeNull());
});

// Review of #2128, fourth round, R3: it was recognised by the text of the language in use.
it.each([
  ['en', 'Connection error. Check your network.', 'pt'],
  ['pt', 'Erro de conexão. Verifique sua rede.', 'es'],
  ['es', 'Error de conexión. Verifica tu red.', 'en'],
])('takes the %s notice away when the connection is back in another language', async (language, text, next) => {
  await act(async () => { await i18n.changeLanguage(language); });
  online.value = false;
  useRideStore.getState().setError(text);
  const { unmount } = await renderScreen(HomeScreen);
  await act(async () => { await i18n.changeLanguage(next); });
  expect(useRideStore.getState().error).toBe(text);
  await unmount();
  online.value = true;
  await renderScreen(HomeScreen);
  await waitFor(() => expect(useRideStore.getState().error).toBeNull());
});

it('leaves what the server said, in any language', async () => {
  useRideStore.getState().setError('Este servicio no está disponible en este momento. Elige otro.');
  await renderScreen(HomeScreen);
  await act(async () => { await i18n.changeLanguage('en'); });
  expect(useRideStore.getState().error).toBe('Este servicio no está disponible en este momento. Elige otro.');
});
