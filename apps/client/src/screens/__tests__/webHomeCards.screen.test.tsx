// ============================================================
// TG-100 round 2 (B2): the Expo Web home before a trip is chosen.
//
// With no origin and destination the service list was drawn at opacity 0.5,
// the fare card at 0.6 and a Moto Deportiva that cannot be asked for at 0.55.
// The subtitles and the hint under those opacities fell to 2.1–3.1:1. The
// informative text now keeps full opacity; only the pictures are dimmed.
// Measured on the rendered screen, through every ancestor's background and
// opacity, in both themes.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { act } from 'react';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { painted, textElement } from './renderedContrast';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null }));
vi.mock('@/components/WebAddressInput', () => ({ WebAddressInput: () => null }));

import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const PAGE = { light: '#f5f5f5', dark: '#0A0E1A' } as const;
const phone = Platform.OS;
let backend: FakeSupabase;

beforeEach(async () => {
  (Platform as { OS: string }).OS = 'web';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, []));
  // A pilot on a ride: the card shows, and cannot be asked for (motoLocked).
  backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'busy', waiting: false }));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => {
  (Platform as { OS: string }).OS = phone;
  themeStore.setState({ resolvedScheme: 'light' } as never);
});

describe.each(['light', 'dark'] as const)('Expo Web home with no trip, %s theme', (mode) => {
  it('keeps every subtitle, the Moto Deportiva state and the estimate hint at 4.5:1 or more', async () => {
    themeStore.setState({ resolvedScheme: mode } as never);
    await renderScreen(HomeScreen);
    await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
    await waitFor(() => textElement('Ocupada · en un viaje'), 10000);

    const texts = [
      'Hasta 3 personas', 'Rápido', 'Exclusiva', 'Cómodo', 'Premium',
      'Ocupada · en un viaje',
      'Selecciona origen y destino para ver el estimado',
    ];
    for (const text of texts) {
      const p = painted(textElement(text), PAGE[mode]);
      expect(p.ratio, `${mode} "${text}": ${p.text} on ${p.background}`).toBeGreaterThanOrEqual(4.5);
    }
  }, 30000);
});
