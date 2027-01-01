// ============================================================
// Booking with a stop across the bay whose cost the server does not answer (TG-89, review of #2128,
// R2): the reason was always in Spanish, also with the app in English or Portuguese. And the one of
// a lost connection, now in the rider's language too, still goes away when it is back.
// ============================================================
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, useState } from 'react';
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
  useRideStore.getState().setError(text, 'NETWORK');
  await renderScreen(HomeScreen);
  await waitFor(() => expect(useRideStore.getState().error).toBeNull());
});

it.each(['en', 'pt'])('clears a network notice after changing from %s to Spanish offline', async (language) => {
  online.value = false;
  await act(async () => { await i18n.changeLanguage(language); });
  useRideStore.getState().setError(i18n.t('common:errors.network'), 'NETWORK');
  let renderAgain!: () => void;
  await renderScreen(() => {
    const [, refresh] = useState(0);
    renderAgain = () => refresh((n) => n + 1);
    return <HomeScreen />;
  });
  await act(async () => { await i18n.changeLanguage('es'); });
  expect(useRideStore.getState().error).not.toBeNull();
  await act(async () => { online.value = true; renderAgain(); });
  await waitFor(() => expect(useRideStore.getState().error).toBeNull());
  expect(useRideStore.getState().errorCode).toBeNull();
});

it('keeps a server rejection on reconnection, even if its text is the network translation', async () => {
  online.value = false;
  let renderAgain!: () => void;
  await renderScreen(() => {
    const [, refresh] = useState(0);
    renderAgain = () => refresh((n) => n + 1);
    return <HomeScreen />;
  });
  const text = i18n.t('common:errors.network');
  await act(async () => {
    useRideStore.getState().setError('Transport failed', 'NETWORK');
    useRideStore.getState().setError(text);
    online.value = true;
    renderAgain();
  });
  expect(useRideStore.getState().error).toBe(text);
  expect(useRideStore.getState().errorCode).toBeNull();
});
