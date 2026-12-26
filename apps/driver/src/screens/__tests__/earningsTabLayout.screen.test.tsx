// ============================================================
// TG-104, decision D26 (one gutter of 20, 14 on top): the driver's Ganancias tab
// put 16 pt of its own inside the padded Screen, 36 pt on each side, with a white
// strip beside the cream page. Every state is checked: loading, with trips, with
// none, and a read that failed (the tab then shows its empty state).
//
// The bar chart works out its first width from the window and the tab's margin
// (onLayout measures it after), so it has to follow the margin: with the old
// numbers it was 40 pt wider than the inside of its card. jsdom lays nothing out,
// so the room inside the card is worked out from the margins that are drawn.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dimensions } from 'react-native';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { sideMargin } from '@tricigo/screen-test/brand-layout';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { SCREEN_GUTTER } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import EarningsScreen from '../../../app/(tabs)/earnings';
import { expectTabMargins } from './support/creamPage';

// Records className, which react-native-web drops, so the margins can be read.
vi.mock('react-native', async (original) =>
  (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()));

const DRIVER = 'd0000000-0000-4000-8000-000000000104';
const PROFILE = 'df000000-0000-4000-8000-000000000104';
const label = (key: string) => tr(`earnings.${key}`, { ns: 'driver' });

let backend: FakeSupabase;
let rides: () => Response | Promise<Response>;

/** A trip completed today at noon on the phone's clock, which is how the tab counts days. */
function todaysTrip() {
  const now = new Date();
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).toISOString();
  return {
    id: 'ride-1', status: 'completed', created_at: at, completed_at: at, final_fare_cup: 2000, estimated_fare_cup: 2000,
    tip_amount: 0, service_type: 'triciclo_basico', payment_method: 'cash', pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional',
    ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 300 }],
  };
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  rides = () => json([todaysTrip()]);
  backend.onPath('/rest/v1/rides', () => rides());
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER } as never });
});
afterEach(() => vi.restoreAllMocks());

function phoneWidth(width: number) {
  const realGet = Dimensions.get.bind(Dimensions);
  vi.spyOn(Dimensions, 'get').mockImplementation((dim) => ({ ...realGet(dim), width }));
}

/** The hero card, the tab's first element in every state. */
const hero = () => getByText(label('breakdown_net')).parentElement!.parentElement as HTMLElement;
const tabs = () => document.querySelector<HTMLElement>('[role="tablist"]')!;

describe.each([320, 360])('driver Ganancias at %i pt (TG-104)', (width) => {
  beforeEach(() => phoneWidth(width));

  it('has one 20 pt gutter with trips, and a chart as wide as the inside of its card', async () => {
    await renderScreen(EarningsScreen);
    await waitFor(() => getByText(label('hourly_activity')));
    expectTabMargins(hero());
    expect(sideMargin(tabs())).toBe(SCREEN_GUTTER);

    await press(document.querySelector<HTMLElement>(`[role="tab"][aria-label="${label('week')}"]`)!);
    const svg = await waitFor(() => {
      const el = document.querySelector('svg');
      if (!el) throw new Error('no chart yet');
      return el;
    });
    const card = svg.parentElement as HTMLElement;
    expect(sideMargin(card)).toBe(SCREEN_GUTTER);
    // The card's padding is 12 and its border 1, on each side.
    expect(Number(svg.getAttribute('width'))).toBe(width - 2 * sideMargin(card) - 2 * 13);
  });

  it('keeps it while the figures load', async () => {
    rides = () => new Promise<Response>(() => undefined);
    await renderScreen(EarningsScreen);
    getByText('—');
    expectTabMargins(hero());
    const skeletons = hero().nextElementSibling as HTMLElement;
    expect(skeletons.children).toHaveLength(3);
    expect(sideMargin(skeletons.firstElementChild!)).toBe(SCREEN_GUTTER);
  });

  it('keeps it without trips', async () => {
    rides = () => json([]);
    await renderScreen(EarningsScreen);
    await waitFor(() => getButton(label('go_online_cta')));
    expectTabMargins(hero());
    expect(sideMargin(tabs())).toBe(SCREEN_GUTTER);
    expect(sideMargin(getByText(label('no_earnings_today_title')))).toBe(SCREEN_GUTTER);
  });

  it('keeps it when the read fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rides = () => json({ message: 'Unavailable' }, { status: 503 });
    await renderScreen(EarningsScreen);
    // A failed read is not an empty period (TG-36): it says so and offers a retry.
    const title = await waitFor(() => getByText(label('load_error')));
    getButton('Reintentar');
    expectTabMargins(hero());
    expect(sideMargin(tabs())).toBe(SCREEN_GUTTER);
    // The box of the message starts on the gutter; its text is centred inside it.
    expect(sideMargin(title.parentElement!)).toBe(SCREEN_GUTTER);
  });
});
