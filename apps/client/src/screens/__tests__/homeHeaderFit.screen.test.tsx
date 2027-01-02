// TG-336: at 360 dp, with the weather chip and a "99+" unread count on the bell,
// the home header overflowed: the avatar sat 4 pt from the screen edge and the
// chip touched the logo. The logo keeps its width, the action cluster shrinks
// with a gap from the logo, the chip is what gives way (the city truncates) and
// the badge has a width cap. jsdom cannot lay this out, so this checks the
// styles that produce it on the real home screen (device check pending).
import { beforeEach, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('@/hooks/useWeather', () => ({
  useWeather: () => ({ data: { tempC: 31, conditionCode: 800, city: 'Centro Habana', fetchedAt: 0 } }),
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
  role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', req => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', req =>
    restRowsResponse(req, req.path.includes('notification_center_enabled') ? [{ value: true }] : []));
  backend.onPath('/rest/v1/notifications', req =>
    req.method === 'HEAD'
      ? new Response(null, { status: 200, headers: { 'Content-Range': '*/130' } })
      : emptyRestResponse(req));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

const byTestId = (id: string) => {
  const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!el) throw new Error(`missing ${id}`);
  return el;
};

it('fits the header at 360 dp with the weather chip and a 99+ badge', async () => {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  const badge = await waitFor(() => byTestId('home-unread-badge'));
  await waitFor(() => expect(badge.textContent).toBe('99+'));
  expect(getByText('Centro Habana')).toBeTruthy();

  const logo = getComputedStyle(byTestId('home-logo'));
  expect(logo.flexShrink).toBe('0');
  const actions = getComputedStyle(byTestId('home-header-actions'));
  expect(actions.flexShrink).toBe('1');
  expect(actions.minWidth).toBe('0px');
  expect(parseFloat(actions.marginLeft)).toBeGreaterThanOrEqual(12);
  expect(parseFloat(getComputedStyle(badge).maxWidth)).toBeLessThanOrEqual(28);

  // The weather chip shrinks first: the chip and its city may shrink, nothing else.
  const city = getByText('Centro Habana');
  const chip = city.parentElement!;
  expect(getComputedStyle(chip).flexShrink).toBe('1');
  expect(getComputedStyle(chip).minWidth).toBe('0px');
  expect(getComputedStyle(city).flexShrink).toBe('1');

  // The page gutter stays at 20 dp (at least 16).
  const scroll = byTestId('home-scroll');
  const content = scroll.firstElementChild as HTMLElement;
  expect(parseFloat(getComputedStyle(content).paddingLeft)).toBeGreaterThanOrEqual(16);
  expect(parseFloat(getComputedStyle(content).paddingRight)).toBeGreaterThanOrEqual(16);
}, 30000);
