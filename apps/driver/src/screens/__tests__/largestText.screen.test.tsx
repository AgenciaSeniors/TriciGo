// ============================================================
// With the largest text of an iPhone three things were cut in the driver app (seen on 2026-12-26):
// "Desconectar" ran out of its button, the fare of a finished trip broke "TriciCoin" in two and
// "Comisión" broke in the history of TriciCoin. The dollars of the balance were orange at 1.9:1.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { Animated } from 'react-native';
import type { Ride, WalletMovement } from '@tricigo/types';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { getButton, getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { contrast, parseColor } from './support/nativewindColors';

const phone = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark', text: 1 }));
vi.mock('react-native', async (original) => {
  const real = await original<{ useWindowDimensions: () => object }>();
  return { ...real, useColorScheme: () => phone.scheme, useWindowDimensions: () => ({ ...real.useWindowDimensions(), fontScale: phone.text }) };
});
vi.mock('nativewind', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useColorScheme: () => ({ colorScheme: phone.scheme, setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
}));
// react-native-web drops maxFontSizeMultiplier: here it stays readable.
vi.mock('@tricigo/ui/Text', async (original) => {
  const real = await original<{ Text: React.ComponentType<Record<string, unknown>> }>();
  return { ...real, Text: (props: Record<string, unknown>) => <real.Text {...props} dataSet={{ max: String(props.maxFontSizeMultiplier ?? '') }} /> };
});
vi.mock('@/hooks/useDriverRide', () => ({ useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }) }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverRideStore } from '@/stores/ride.store';
import WalletScreen from '../../../app/(tabs)/wallet';

const DRIVER = 'd0000000-0000-4000-8000-000000000001';
const ACCOUNT = 'ac000000-0000-4000-8000-000000000001';
const D = { ns: 'driver' };
const noop = vi.fn();
const home: HomeBottomSheetProps = {
  isOnline: true, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
  needsSelfieCheck: false, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: false,
  todayEarnings: { amount: 4420, trips: 2 }, yesterdayEarnings: null, userName: 'Triciclo',
  navCountdown: null, nearestHotZone: null, nearestHotspot: null,
  fatigueLevel: 'none', sessionHours: 0,
  credit: 5000, lastRideEarning: null, topInset: 84, containerHeight: 736,
  onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
  onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
  onResendEmailLink: noop, onDismissEmailNotice: noop,
  ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
};
const Home = (p: HomeBottomSheetProps) => <HomeBottomSheet {...p} />;
const Trip = () => <TripCompleteView />;

let backend: FakeSupabase;
beforeEach(async () => {
  Object.assign(phone, { scheme: 'light', text: 1 });
  backend = installFakeSupabase();
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('the two buttons of the home', () => {
  const wraps = () => getComputedStyle(getButton(tr('home.disconnect', D)).parentElement!).flexWrap;

  it('stay side by side with normal text', async () => {
    await renderScreen(Home, home);
    expect(wraps()).not.toBe('wrap');
  });

  it('go one under the other when large text needs it, and no button has a fixed height', async () => {
    phone.text = 2;
    await renderScreen(Home, home);
    expect(wraps()).toBe('wrap');
    const button = getComputedStyle(getButton(tr('home.disconnect', D)));
    expect(button.flexGrow).toBe('1');
    expect(button.height).not.toBe('48px');
    expect(button.minHeight).toBe('48px');
  });
});

it('the fare of a finished trip stops growing before "TriciCoin" is wider than a phone', async () => {
  useDriverRideStore.setState({
    activeTrip: {
      id: '00000000-0000-4000-8000-00000000a101', status: 'completed', service_type: 'moto_standard',
      estimated_fare_cup: 2000, final_fare_cup: 2000, payment_method: 'tricicoin', actual_distance_m: 5200, actual_duration_s: 900,
      tip_amount: 0, wait_time_minutes: 0, wait_time_charge_cup: 0, excess_distance_uncharged_m: 0,
    } as Ride,
  });
  await renderScreen(Trip);
  await waitFor(() => expect(screenText()).toContain('2,000 TriciCoin'));
  const title = Array.from(document.querySelectorAll<HTMLElement>('[data-max]')).find((el) => el.textContent?.includes('2,000 TriciCoin'))!;
  // "TriciCoin" is 195 points wide at 48, and the narrowest phone leaves it 272.
  expect(195 * Number(title.dataset.max)).toBeLessThanOrEqual(272);
});

describe('TriciCoin of the driver', () => {
  const open = async () => {
    backend.onPath('/rest/v1/rpc/get_wallet_summary', () =>
      json([{ available_balance: 979, held_balance: 0, total_earned: 8546, total_spent: 7567, currency: 'TRC', account_id: ACCOUNT }]));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ id: ACCOUNT, balance: 979, held_balance: 0, anchor_usd_cents: 3, unbacked_cup: 950 }]));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970, source: 'eltoque_api', fetched_at: new Date().toISOString(), created_at: new Date().toISOString(), is_current: true }]));
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([{
      account_id: ACCOUNT, account_type: 'tricicoin', transaction_id: '1', created_at: '2026-12-25T15:20:00Z', txn_type: 'commission', txn_status: 'posted',
      reference_category: null, kind: 'commission', net_amount: -375, leg_amounts: [-375], ride_id: null, payment_intent_id: null, gift_note: null, gift_reversed: null,
    } as unknown as WalletMovement]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('375 CUP'));
  };

  it.each([[1, '100px'], [2, '200px']])('at %s times the size, the title of a movement keeps %s', async (scale, width) => {
    phone.text = scale;
    await open();
    expect(getComputedStyle(getByText('Comisión').parentElement!).minWidth).toBe(width);
  });

  it.each([['light', cubanLight], ['dark', cubanDark]] as const)('the dollars of the balance read at 4.5:1 in the %s theme', async (scheme, palette) => {
    phone.scheme = scheme;
    await open();
    await waitFor(() => expect(screenText()).toContain('≈'));
    const line = Array.from(document.querySelectorAll<HTMLElement>('*')).find((el) => el.children.length === 0 && el.textContent?.startsWith('≈'))!;
    const card = scheme === 'light' ? '#FFFBF5' : '#18203A';
    expect(contrast(parseColor(getComputedStyle(line).color)!, parseColor(card)!)).toBeGreaterThanOrEqual(4.5);
    expect(palette.ink.secondary).toBeDefined();
  });
});
