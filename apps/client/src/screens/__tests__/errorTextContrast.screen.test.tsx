// ============================================================
// TG-100: the errors a rider reads, on what is painted behind them.
//
// `<Text color="error">` was the light red #EF4444 everywhere: 3.76:1 on white
// and 3.65:1 on the cream page, where a text needs 4.5:1. Errors now use the two
// inks of the shared field: error.dark in the light theme, error.onDark in the
// dark one. The surface comes from the rendered screen, in both themes.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, smsPausedResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { colors } from '@tricigo/theme';
import type { Ride } from '@tricigo/types';
import { ArrivalRequestCard } from '@/components/ArrivalRequestCard';
import { CancelSearchSheet } from '@/components/CancelSearchSheet';
import { ScheduleRideRow } from '@/components/ScheduleRideRow';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { setThemeMode } from '@/stores/theme.store';
import LoginScreen from '../../../app/(auth)/login';
import HomeScreen from '../../../app/(tabs)/index';
import CorporateProfileScreen from '../../../app/profile/corporate';
import GiftScreen from '../../../app/wallet/gift';
import type { Scheme } from '../../../../driver/src/screens/__tests__/support/nativewindColors';
import { startPhone } from '../../../../driver/src/screens/__tests__/support/phoneAppearance';
import { measureText, NORMAL_TEXT } from '../../../../driver/src/screens/__tests__/support/textOnSurface';

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('../../../../driver/src/screens/__tests__/support/nativewindColors'))
    .classNameRecorder(await importOriginal<Record<string, unknown>>()),
  ...(await import('../../../../driver/src/screens/__tests__/support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('../../../../driver/src/screens/__tests__/support/phoneAppearance')).nativewind);
vi.mock('react-native-safe-area-context', async (importOriginal) =>
  (await import('../../../../driver/src/screens/__tests__/support/textOnSurface'))
    .pageRecorder(await importOriginal<Record<string, unknown>>()));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('@/components/GiftQrScanner', () => ({ GiftQrScanner: () => null }));
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const FRIEND = '00000000-0000-4000-8000-00000000d002';
/** The booking sheet and the panel of the trip, which loose components sit on. */
const SHEET: Record<Scheme, string> = { light: '#FFFFFF', dark: '#11172A' };

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => {
  startPhone('light');
  setThemeMode('light');
});

const CASES: { name: string; base?: Record<Scheme, string>; show: () => Promise<HTMLElement> }[] = [
  {
    name: 'sign-in: the SMS are paused',
    show: async () => {
      backend.onFunction('send-sms-otp', () => smsPausedResponse());
      await renderScreen(LoginScreen);
      await typeInto(getField('5XXXXXXX o 6XXXXXXX'), '50000001');
      await press(getButton('Enviar código'));
      return getByText(tr('auth.sms_paused'));
    },
  },
  {
    name: 'booking: there is no price',
    show: async () => {
      await renderScreen(HomeScreen);
      await waitFor(() => getByText('¿A dónde vamos hoy?'));
      await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
      await waitFor(() => getByText('Lugares populares'));
      await press(getByText('Hotel Nacional'));
      const problem = () => document.querySelector<HTMLElement>('[data-testid="fare-problem"]');
      await waitFor(() => expect(problem()?.textContent).toBeTruthy());
      return problem()!;
    },
  },
  {
    name: 'a ride for later: the hour is too soon',
    base: SHEET,
    show: async () => {
      await renderScreen(ScheduleRideRow, { value: new Date(Date.now() + 60_000), onChange: () => undefined });
      return getByText(tr('schedule.too_soon'));
    },
  },
  {
    name: 'canceling the search did not go through',
    show: async () => {
      await renderScreen(CancelSearchSheet, { visible: true, isLoading: false, error: 'x', onClose: () => undefined, onConfirm: () => undefined });
      return getByText(tr('ride.cancel_search_error', { ns: 'rider' }));
    },
  },
  {
    name: 'the driver asks for an arrival: the "no" was not saved',
    base: SHEET,
    show: async () => {
      const ride = { id: '33333333-3333-4333-8333-333333333333', status: 'driver_en_route', gps_override_requested_at: '2026-12-10T12:00:00Z' };
      await renderScreen(() => (
        <ArrivalRequestCard ride={ride as unknown as Ride} userId={RIDER.id} driverName="Ana" isDark={document.documentElement.dataset.scheme === 'dark'} />
      ));
      await press(getButton('No lo veo'));
      return getByText(tr('ride.arrival_no_not_sent', { ns: 'rider' }));
    },
  },
  {
    name: 'gift: there is not enough balance',
    show: async () => {
      backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 50, held_balance: 0 }]));
      backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json('QAMOTO73'));
      backend.onPath('/rest/v1/rpc/find_user_by_gift_code', () => json([{ id: FRIEND, full_name: 'Ana Friend' }]));
      setSearchParams({ code: 'FRIEND01' });
      await renderScreen(GiftScreen);
      await waitFor(() => getField('0'));
      await typeInto(getField('0'), '100');
      return getByText(tr('gift.insufficient'));
    },
  },
  {
    name: 'company account: the request was rejected',
    show: async () => {
      backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [{
        id: '00000000-0000-4000-8000-00000000c0a1', name: 'Empresa de prueba', status: 'rejected', created_by: RIDER.id,
        suspended_reason: null, contact_phone: '+5350000001', contact_email: null, is_fleet_owner: false,
        created_at: '2026-12-10T12:00:00Z',
      }]));
      await renderScreen(CorporateProfileScreen);
      await waitFor(() => getByText(tr('corporate.request_rejected_title', { ns: 'rider' })));
      return getByText(tr('corporate.request_rejected_title', { ns: 'rider' }));
    },
  },
];

describe.each(['light', 'dark'] as const)('rider errors in the %s theme (TG-100)', (scheme: Scheme) => {
  it.each(CASES)('$name reads', async ({ show, base }) => {
    startPhone(scheme);
    setThemeMode(scheme);
    document.documentElement.dataset.scheme = scheme;
    const { ratio, ink, label } = await measureText(await show(), scheme, base?.[scheme]);
    expect(ratio, label).toBeGreaterThanOrEqual(NORMAL_TEXT);
    // The same red as the error of a field.
    expect([colors.error.dark, colors.error.onDark].map((c) => c.toUpperCase()), label).toContain(ink);
  });
});
