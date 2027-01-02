// ============================================================
// With the largest text of an iPhone three things were cut in the driver app (seen on 2026-12-26):
// "Desconectar" ran out of its button, the fare of a finished trip broke "TriciCoin" in two and
// "Comisión" broke in the history of TriciCoin. On Android, with the text at 200%, the names of La Piquera too.
// On 2027-01-01, at 194 % on an iPhone: the "70" of the bell, and "0% vs a…" on the home.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { Animated } from 'react-native';
import type { Ride, WalletMovement } from '@tricigo/types';
import { getButton, getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const phone = vi.hoisted(() => ({ text: 1 }));
vi.mock('react-native', async (original) => {
  const real = await original<{ useWindowDimensions: () => object; Text: React.ComponentType<Record<string, unknown>> }>();
  return {
    ...real,
    useWindowDimensions: () => ({ ...real.useWindowDimensions(), fontScale: phone.text }),
    // react-native-web drops these two.
    Text: (props: Record<string, unknown>) => (
      <real.Text {...props} dataSet={{ ...(props.dataSet as object), cap: String(props.maxFontSizeMultiplier ?? ''), shrinks: String(!!props.adjustsFontSizeToFit) }} />
    ),
  };
});
// react-native-web drops maxFontSizeMultiplier: here it stays readable.
vi.mock('@tricigo/ui/Text', async (original) => {
  const real = await original<{ Text: React.ComponentType<Record<string, unknown>> }>();
  return { ...real, Text: (props: Record<string, unknown>) => <real.Text {...props} dataSet={{ max: String(props.maxFontSizeMultiplier ?? '') }} /> };
});
vi.mock('@/hooks/useDriverRide', () => ({ useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }) }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

import { StreetPicker } from '@/components/assistant/StreetPicker';
import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { NotificationBell } from '@/components/NotificationBell';
import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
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
  phone.text = 1;
  backend = installFakeSupabase();
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('the two buttons of the home', () => {
  const row = () => getComputedStyle(getButton(tr('home.disconnect', D)).parentElement!);

  it('stay side by side with normal text', async () => {
    await renderScreen(Home, home);
    expect(row().flexDirection).toBe('row');
  });

  it('go one under the other when large text needs it, and no button has a fixed height', async () => {
    phone.text = 2;
    await renderScreen(Home, home);
    // Never a row that wraps by itself: the sheet has to know its height before it is laid out.
    expect(row().flexDirection).toBe('column');
    expect(row().flexWrap).not.toBe('wrap');
    const button = getComputedStyle(getButton(tr('home.disconnect', D)));
    expect(button.height).not.toBe('48px');
    expect(button.minHeight).toBe('48px');
  });
});

describe('the count of the bell', () => {
  const badge = () => document.querySelector<HTMLElement>('[data-testid="bell-unread"]')!;
  const px = (value: string) => parseFloat(value);

  it.each([1, 1.3, 1.94, 3])('is whole in its box with the text at %s', async (text) => {
    phone.text = text;
    useNotificationStore.setState({ unreadCount: 70 });
    await renderScreen(NotificationBell);
    const count = badge().firstElementChild as HTMLElement;
    expect(count.textContent).toBe('70');
    const box = getComputedStyle(badge());
    const letters = getComputedStyle(count);
    const line = (px(letters.lineHeight) || px(letters.fontSize) * 1.2) * Math.min(text, Number(count.dataset.cap || 99));
    expect(px(box.height)).toBeGreaterThanOrEqual(line);
    // What it grows goes up, not over the bell: its lower edge stays at 14 of the 44 points.
    expect(px(box.top) + px(box.height)).toBe(14);
  });

  it('with normal text it is as it was', async () => {
    useNotificationStore.setState({ unreadCount: 120 });
    await renderScreen(NotificationBell);
    expect(badge().textContent).toBe('99+');
    const { height, minWidth, top, right } = getComputedStyle(badge());
    expect([height, minWidth, top, right]).toEqual(['16px', '16px', '-2px', '-2px']);
  });
});

it('the lines of the day that have one line of room are made smaller, not cut', async () => {
  phone.text = 1.94;
  const line = (words: string) => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="home-summary"] [data-shrinks]')).find((el) => el.textContent === words)!;
  const view = await renderScreen(Home, { ...home, todayEarnings: { amount: 7100, trips: 3 }, yesterdayEarnings: { amount: 7100, trips: 3 } });
  expect(line(`→ 0% ${tr('home.compare_yesterday', D)}`).dataset.shrinks).toBe('true');
  await view.unmount();
  await renderScreen(Home, { ...home, todayEarnings: { amount: null, trips: 3 } });
  expect(line(tr('earnings.amount_unread', D)).dataset.shrinks).toBe('true');
  expect(line(tr('common.retry', D)).dataset.shrinks).toBe('true');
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

it('the names under the four faces of La Piquera stop growing before they are cut', async () => {
  await renderScreen(() => <StreetPicker selected="yani" height={300} onSelect={noop} onTalk={noop} />);
  const under = Array.from(document.querySelectorAll<HTMLElement>('[role="radio"] [data-max]'));
  expect(under.map((name) => name.textContent)).toEqual(['Pancho', 'Yani', 'Rafa', 'Mariela']);
  // "Pancho", the widest, is 42 points wide at 14, and 50 in the widest letters of a phone. The narrowest leaves it 64.
  for (const name of under) expect(50 * Number(name.dataset.max || 2)).toBeLessThanOrEqual(64);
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
});
