// ============================================================
// TG-74: on the home screen, neither the notification sheet nor the OS dialog
// shows on top of the tour; after it, the sheet, and the OS dialog only on
// "Activar notificaciones".
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
  marketing_opt_in: null,
} as const;

let backend: FakeSupabase;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

const SHEET_TITLE = () => tr('notifications.permission_title');

describe('home: tour first, then our sheet, then the OS dialog', () => {
  it('no sheet on top of the tour; after the tour the sheet, and the OS dialog only on tap', async () => {
    useRideStore.getState().resetAll();
    await renderScreen(HomeScreen);
    await waitFor(() => getButton(/Omitir/));

    await sleep(2200);
    expect(screenText()).not.toContain(SHEET_TITLE());
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();

    await press(getButton(/Omitir/));
    await waitFor(() => getByText(SHEET_TITLE()), 5000);
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();

    await press(getButton('Activar notificaciones'));
    await waitFor(() => expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1));
    expect(await AsyncStorage.getItem('@tricigo/onboarding_completed')).toBe('true');
  }, 60000);
});
