// ============================================================
// TG-513: Earnings at 320 dp with the text at 200 %. On an Android phone "Cobraste", "Comisión" and
// "Semana" broke in two, and "0% vs período anterior" ran out of its card.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';

const text = vi.hoisted(() => ({ fontScale: 1 }));
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWindowDimensions: () => ({ width: 320, height: 800, scale: 2, fontScale: text.fontScale }),
}));
// Charts and heat maps are drawings the test cannot read.
vi.mock('@/components/EarningsBarChart', () => ({ EarningsBarChart: () => null }));
vi.mock('@/components/HourlyHeatmap', () => ({ HourlyHeatmap: () => null }));
vi.mock('@/components/EarningsByZoneChart', () => ({ EarningsByZoneChart: () => null }));

import EarningsScreen from '../../../app/(tabs)/earnings';

const USER = 'd5130000-0000-4000-8000-000000000001';
const PROFILE = 'd5130000-0000-4000-8000-000000000002';
const now = new Date().toISOString();
const TRIP = {
  id: 'a5130000-0000-4000-8000-000000000001', status: 'completed', created_at: now, completed_at: now,
  final_fare_cup: 2000, estimated_fare_cup: 2000, final_fare_trc: 2000, tip_amount: 0, discount_amount_cup: 0,
  shared_ride_discount_cup: 0, actual_distance_m: 3000, actual_duration_s: 600, service_type: 'moto_standard',
  payment_method: 'cash', pickup_address: 'El Capitolio', dropoff_address: 'Hotel Nacional',
  pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
  ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 300 }],
};

const D = { ns: 'driver' };
const commission = () => queryAllByText(tr('earnings.tx_commission', D))[0]!;
const style = (el: Element) => getComputedStyle(el);

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', () => json([TRIP]));
  await backend.signIn({ id: USER });
  useAuthStore.setState({ user: { id: USER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: USER } as never });
});

describe('Earnings with large text (TG-513)', { timeout: 30_000 }, () => {
  it('at 200 % each amount goes under its name, and a tab takes what its name needs', async () => {
    text.fontScale = 2;
    await renderScreen(EarningsScreen);
    await waitFor(() => expect(screenText()).toContain(formatCUP(1700)));
    const row = commission().parentElement!;
    expect(style(row).flexDirection).toBe('column');
    expect(row.lastElementChild!.textContent).toContain(formatCUP(300).replace('-', ''));
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    expect(tabs).toHaveLength(3);
    for (const tab of tabs) expect(style(tab).flexBasis).toBe('auto');
  });

  it('at the normal size they stay side by side, and the tabs in thirds', async () => {
    text.fontScale = 1;
    await renderScreen(EarningsScreen);
    await waitFor(() => expect(screenText()).toContain(formatCUP(1700)));
    expect(style(commission().parentElement!).flexDirection).toBe('row');
    for (const tab of document.querySelectorAll('[role="tab"]')) expect(['0%', '0px']).toContain(style(tab).flexBasis);
  });

  it('the trend stays inside its card: its words take a second line', async () => {
    text.fontScale = 2;
    await renderScreen(EarningsScreen);
    await waitFor(() => expect(screenText()).toContain(tr('earnings.vs_prev_period', D)));
    const words = getByText(new RegExp(tr('earnings.vs_prev_period', D)));
    expect(style(words).flexShrink).toBe('1');
    expect(style(words.parentElement!).maxWidth).toBe('100%');
  });
});
