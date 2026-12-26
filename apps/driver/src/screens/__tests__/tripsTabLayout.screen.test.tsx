// ============================================================
// TG-104, decision D26 (one gutter of 20, 14 on top, the title in Bricolage bold
// 24): the driver's Mis viajes tab put 16 pt of its own inside the padded Screen,
// 36 pt on each side, with a white strip beside the cream page. Every state is
// checked: loading, the list and its «Cargar más», the notice of a subsidy that could
// not be read (TG-36), both empty ones and a failed read.
//
// jsdom lays nothing out, so the title's line is worked out from the margins that
// are drawn and compared with the width of the longest title, measured with
// Chromium from the app's own Bricolage 24 (pt «Minhas viagens», 175.8).
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { sideMargin } from '@tricigo/screen-test/brand-layout';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { SCREEN_GUTTER } from '@tricigo/theme';
import { useDriverStore } from '@/stores/driver.store';
import TripsScreen from '../../../app/(tabs)/trips';
import { expectTabMargins } from './support/creamPage';

// Records className, which react-native-web drops, so the margins can be read.
vi.mock('react-native', async (original) =>
  (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()));
vi.mock('expo-sharing', () => ({ shareAsync: vi.fn(), isAvailableAsync: vi.fn(() => Promise.resolve(false)) }));

const label = (key: string) => tr(`trips_history.${key}`, { ns: 'driver' });
const LONGEST_TITLE = 175.8;

function trip(n: number) {
  const at = new Date(Date.UTC(2026, 11, 1, 12, n)).toISOString();
  return {
    id: `t${n}`, status: 'completed', created_at: at, completed_at: at, final_fare_cup: 1544, estimated_fare_cup: 1544,
    payment_method: 'cash', pickup_address: `Origen ${n}`, dropoff_address: 'Parque Central', exchange_rate_usd_cup: 695, ride_pricing_snapshots: [],
  };
}

let backend: FakeSupabase;
let rides: () => Response | Promise<Response>;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  // A full page of 20, so «Cargar más» shows.
  rides = () => json(Array.from({ length: 20 }, (_, i) => trip(i + 1)));
  backend.onPath('/rest/v1/rides', () => rides());
  useDriverStore.getState().setProfile({ id: 'd1' } as never);
});

function expectTopOfTab() {
  const title = getByText(label('title'));
  // The title's row holds the export button too: the row carries the gutter.
  expectTabMargins(title);
  const { fontFamily, fontSize, letterSpacing } = title.style;
  expect([fontFamily, fontSize, letterSpacing]).toEqual(['BricolageGrotesque_700Bold', '24px', '-0.5px']);
  // The filters are a white box with a padding of their own, like the cards: the box is on the gutter.
  expect(sideMargin(getButton(label('filters')).parentElement!)).toBe(SCREEN_GUTTER);
}

describe('driver Mis viajes (TG-104)', () => {
  it('has one 20 pt gutter for the title, the filters, the cards and «Cargar más»', async () => {
    await renderScreen(TripsScreen);
    await waitFor(() => getButton(label('load_more')));
    expectTopOfTab();
    expect(sideMargin(getButton(/Origen 1\b/))).toBe(SCREEN_GUTTER);
    expect(sideMargin(getButton(label('load_more')))).toBe(SCREEN_GUTTER);
  });

  it('puts the notice of a subsidy that could not be read on the same gutter', async () => {
    rides = () => json([{ ...trip(1), discount_amount_cup: 200, shared_ride_discount_cup: 0 }]);
    backend.onPath('/rest/v1/ledger_transactions', () => json({ code: '57014', message: 'timeout' }, { status: 500 }));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderScreen(TripsScreen);
    const notice = await waitFor(() => getByText(tr('earnings.subsidy_unread', { ns: 'driver' })));
    expectTopOfTab();
    expect(sideMargin(notice)).toBe(SCREEN_GUTTER);
  });

  it.each([320, 360])('at %i pt the title fits on its line beside the export button', async (width) => {
    await renderScreen(TripsScreen);
    const exportButton = await waitFor(() => getButton(label('export_csv')));
    const title = getByText(label('title'));
    const row = exportButton.parentElement!;
    expect(row.contains(title)).toBe(true);
    const room = width - 2 * sideMargin(title) - parseFloat(getComputedStyle(exportButton).width);
    expect(room).toBe(width - 40 - 44);
    expect(room).toBeGreaterThanOrEqual(LONGEST_TITLE);
    // With a larger system font it wraps and leaves the button where it is.
    expect(title.style.flexShrink).toBe('1');
  });

  it('keeps it while the trips load', async () => {
    rides = () => new Promise<Response>(() => undefined);
    await renderScreen(TripsScreen);
    expectTopOfTab();
    const skeletons = Array.from(document.querySelectorAll<HTMLElement>('div')).filter((el) => el.style.height === '130px');
    expect(skeletons).toHaveLength(5);
    expect(sideMargin(skeletons[0]!)).toBe(SCREEN_GUTTER);
  });

  it('keeps it with no trips, filtered or not', async () => {
    rides = () => json([]);
    await renderScreen(TripsScreen);
    await waitFor(() => getButton(label('clear_filters')));
    expectTopOfTab();
    expect(sideMargin(getByText(label('no_results_title')))).toBe(SCREEN_GUTTER);
    await press(getButton(label('clear_filters')));
    await waitFor(() => getButton(label('go_online_cta')));
    expectTopOfTab();
    expect(sideMargin(getByText(label('no_trips_title')))).toBe(SCREEN_GUTTER);
  });

  it('keeps it when the read fails', async () => {
    rides = () => json({ message: 'Unavailable' }, { status: 503 });
    await renderScreen(TripsScreen);
    const title = await waitFor(() => getByText(label('error_title')));
    expectTopOfTab();
    // The error box carries the gutter; what is centred inside it has its own padding.
    const box = Array.from({ length: 6 }).reduce<HTMLElement[]>((up) => [...up, up[up.length - 1]!.parentElement!], [title])
      .find((el) => el.style.paddingLeft === `${SCREEN_GUTTER}px`);
    expect(box, 'a box on the gutter around the error').toBeTruthy();
    expect(sideMargin(box!)).toBe(0);
  });
});
