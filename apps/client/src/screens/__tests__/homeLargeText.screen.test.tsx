// P35, from the Android emulator with text at 200 %: on the home the balance came
// out tiny beside its own unit, the weather chip sat on top of the theme button and
// the bell's count was cut; in the search the categories read «Hospit…», «Farmac…».
// jsdom does not lay out, so this checks the styles that decide it, on the real
// screens; the room itself was measured in Chromium (the images of the pull request).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Dimensions } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getButton, getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { BalanceHeroCard, servicesPerRow } from '@tricigo/ui';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';
import { contrast } from './colour';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('@/hooks/useWeather', () => ({
  useWeather: () => ({ data: { tempC: 31, conditionCode: 800, city: 'Centro Habana', fetchedAt: 0 } }),
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
  role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;

/** The person's font size setting. */
function fontScale(scale: number) {
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 800, scale: 2, fontScale: scale });
}

const byTestId = (id: string) => {
  const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!el) throw new Error(`missing ${id}`);
  return el;
};
const px = (value: string) => parseFloat(value);

async function openHome() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await waitFor(() => expect(byTestId('home-unread-badge').textContent).toBe('99+'));
}

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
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
afterEach(() => vi.restoreAllMocks());

it('at 200 % the unit and the dollars go under the amount, which keeps its size', async () => {
  fontScale(2);
  await openHome();
  const row = byTestId('balance-row');
  expect(getComputedStyle(row).flexWrap).toBe('wrap');
  const amount = row.firstElementChild as HTMLElement;
  expect(getComputedStyle(amount).flexWrap).toBe('wrap');
  // Under the amount, the unit starts at its left edge.
  const unit = amount.lastElementChild as HTMLElement;
  expect(unit.textContent).toBe('TriciCoin');
  expect(px(getComputedStyle(unit).marginLeft)).toBe(0);
}, 30_000);

it('at 200 % the weather chip shows the temperature alone, and still says the city', async () => {
  fontScale(2);
  await openHome();
  const chip = document.querySelector<HTMLElement>('[aria-label*="Centro Habana"]');
  expect(chip?.textContent).toContain('31°');
  expect(chip?.textContent).not.toContain('Centro Habana');
}, 30_000);

it('at 200 % the badge of the bell grows as much as its count', async () => {
  fontScale(2);
  await openHome();
  const badge = getComputedStyle(byTestId('home-unread-badge'));
  // The count grows up to 1.3 times: a 12 px line is 15.6 and «99+» goes from 24 to 31 px wide.
  expect(px(badge.height)).toBeGreaterThanOrEqual(12 * 1.3);
  expect(px(badge.maxWidth)).toBeGreaterThanOrEqual(24 * 1.3);
}, 30_000);

it('at the normal size the home is as it was', async () => {
  fontScale(1);
  await openHome();
  expect(getComputedStyle(byTestId('balance-row')).flexWrap).not.toBe('wrap');
  expect(getByText('Centro Habana')).toBeTruthy();
  expect(px(getComputedStyle(byTestId('home-unread-badge')).height)).toBe(18);
}, 30_000);

it.each([['light', cubanLight.bg.elev1], ['dark', cubanDark.bg.elev1]] as const)('the label of the balance reads on its card in %s', async (mode, card) => {
  await renderScreen(BalanceHeroCard, { balanceTc: 12500, balanceUsd: 12.76, mode, label: 'Saldo' });
  expect(contrast(getComputedStyle(getByText('SALDO')).color, card)).toBeGreaterThanOrEqual(4.5);
});

it.each([[1, '25%'], [1.15, '25%'], [1.2, '50%'], [2, '50%']])('with text at %s the categories take %s of the row each', async (scale, width) => {
  fontScale(scale);
  await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true });
  const tile = await waitFor(() => getButton('Hospitales'));
  expect(tile.style.width || getComputedStyle(tile).width).toBe(width);
}, 30_000);

// TG-480: on a phone 360 dp wide the last service read «Mensaj…», also with normal text.
it.each([
  ['five on a phone', 5, 360, 1, 5],
  ['five on a phone 320 dp wide', 5, 320, 1, 3],
  ['five with larger text', 5, 412, 1.2, 3],
  ['six, with Moto Deportiva', 6, 412, 1, 3],
])('%s go in lines of the right size', (_, count, width, scale, perRow) => {
  expect(servicesPerRow(count, width, scale)).toBe(perRow);
});

it.each([[1, '0px'], [2, '30%']])('with text at %s each service starts from %s of the row, and the name can shrink a little', async (scale, basis) => {
  fontScale(scale);
  await openHome();
  const button = getButton('Mensajería');
  const cell = getComputedStyle(button.parentElement!);
  expect(cell.flexBasis).toBe(basis);
  expect(cell.flexGrow).toBe('1');
  // At 360 dp a fifth of the row leaves the name 55 of its 62 points: 0.89 of its size, over the 0.85 it may lose.
  const row = getComputedStyle(button.parentElement!.parentElement!);
  const inner = (360 - 2 * 20 - 4 * px(row.columnGap || row.gap)) / 5 - 2 * px(getComputedStyle(button).paddingLeft) - 2;
  expect(inner / 62).toBeGreaterThanOrEqual(0.85);
}, 30_000);

// Android, 1 January 2027: with a slow connection the first five cards kept the width of five in a line when
// Moto Deportiva came in, and their drawings ran into each other. Drawn again, they take the new width; jsdom
// has no layout, so this checks that they are new cards.
it('when Moto Deportiva comes in late, every service is drawn again in threes', async () => {
  let answer!: () => void;
  const waiting = new Promise<void>((resolve) => { answer = resolve; });
  backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', async () => {
    await waiting;
    return json({ status: 'available', waiting: false });
  });
  fontScale(1);
  await openHome();
  const five = ['Triciclo', 'Moto', 'Auto', 'Confort', 'Mensajería'].map((name) => getButton(name).parentElement!);
  expect(five.map((cell) => getComputedStyle(cell).flexBasis)).toEqual(Array(5).fill('0px'));
  answer();
  await waitFor(() => getButton('Moto Deportiva'));
  expect(five.map((cell) => cell.isConnected)).toEqual(Array(5).fill(false));
  expect(getComputedStyle(getButton('Triciclo').parentElement!).flexBasis).toBe('30%');
}, 30_000);
