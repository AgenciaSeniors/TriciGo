// ============================================================
// Driver Earnings tab (app/(tabs)/earnings.tsx), TG-97 improvements 8, 9 and 11.
//
//  8. The first time the tab opened, "Tu calificación" and "Más métricas" sat
//     under "Actividad por hora": their row came out zero-high (cards with a
//     zero flex basis inside a Pressable whose height came from those cards).
//     jsdom has no layout engine, so the test checks what fixes it: the row is
//     laid out with plain styles (NativeWind classes are dropped in tests, as
//     on a first render where they did not apply) and each card grows from its
//     content instead of from a zero basis.
//  9. "Semana" drew one bar per day with trips, with no other day, and the
//     chart was wider than its card. The week now has Monday to Sunday, and
//     the chart is no wider than the card's inner width.
// 11. "Establecer meta del día" showed under "Semana" too. It is a goal for the
//     day: only under "Hoy".
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Dimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, press, queryAllButtons, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { SCREEN_GUTTER } from '@tricigo/theme';
import EarningsScreen from '../../../app/(tabs)/earnings';

const DRIVER = 'd0000000-0000-4000-8000-000000000097';
const PROFILE = 'df000000-0000-4000-8000-000000000097';

let backend: FakeSupabase;

interface TripRow {
  id: string;
  completed_at: string;
  [column: string]: unknown;
}

/** A trip completed today at noon on the phone's clock (getDateRange counts days on it). */
function todaysTrip(): TripRow {
  const now = new Date();
  const completed = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
  const created = new Date(completed.getTime() - 20 * 60_000);
  return {
    id: 'ride-tg97-1',
    status: 'completed',
    created_at: created.toISOString(),
    completed_at: completed.toISOString(),
    final_fare_cup: 2000,
    estimated_fare_cup: 2000,
    final_fare_trc: 2000,
    tip_amount: 0,
    actual_distance_m: 4000,
    actual_duration_s: 1200,
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    pickup_address: 'Capitolio',
    dropoff_address: 'Hotel Nacional',
    pickup_lat: 23.135,
    pickup_lng: -82.359,
    dropoff_lat: 23.141,
    dropoff_lng: -82.39,
    ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 300 }],
  };
}

/** Answers the trip history read with the trips whose completed_at falls in the asked range. */
function answerRides(trips: TripRow[]) {
  backend.onPath('/rest/v1/rides', (req) => {
    const params = new URL(`http://x${req.path}`).searchParams.getAll('completed_at');
    const from = params.find((p) => p.startsWith('gte.'))?.slice(4);
    const to = params.find((p) => p.startsWith('lte.'))?.slice(4);
    if (!from || !to) return emptyRestResponse(req);
    return json(trips.filter((t) => t.completed_at >= from && t.completed_at <= to));
  });
}

/** The bar chart, once the period's trips have loaded. */
function waitForChart(): Promise<SVGSVGElement> {
  return waitFor(() => {
    const el = document.querySelector('svg');
    if (!el) throw new Error(`No chart yet. Screen text: «${screenText()}»`);
    return el;
  });
}

function periodTab(label: string): HTMLElement {
  const tab = document.querySelector<HTMLElement>(`[role="tab"][aria-label="${label}"]`);
  if (!tab) throw new Error(`No "${label}" tab. Screen text: «${screenText()}»`);
  return tab;
}

beforeEach(async () => {
  backend = installFakeSupabase();
  // Everything the tab reads that a test does not answer comes back empty.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  answerRides([todaysTrip()]);
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER } as never });
});

describe('driver Earnings tab', () => {
  it('shows the month fares, commission, tips and net once each, with no hourly earnings', async () => {
    const base = todaysTrip();
    answerRides([
      { ...base, final_fare_cup: 1000, tip_amount: 50, ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 150 }] },
      { ...base, id: 'ride-tg111-2', final_fare_cup: 820, ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 123 }] },
    ]);
    await renderScreen(EarningsScreen);
    await waitFor(() => getButton('Más métricas'));
    await press(periodTab(tr('earnings.month', { ns: 'driver' })));
    await waitForChart();

    for (const [label, amount] of [
      ['Cobraste', '1,820 CUP'], ['Comisión', '−273 CUP'], ['Propinas', '+50 CUP'], ['Te quedan', '1,597 CUP'],
    ] as const) {
      expect(getByText(label).parentElement!.textContent).toContain(amount);
      expect(queryAllByText(amount)).toHaveLength(1);
    }
    await press(getButton('Más métricas'));
    expect(screenText()).not.toMatch(/CUP\/h|Te llevas/i);
    expect(queryAllByText('Por hora')).toHaveLength(0);
    expect(queryAllByText('−273 CUP')).toHaveLength(1);
  });

  it('8: the rating row is laid out without NativeWind and its cards size from their content', async () => {
    await renderScreen(EarningsScreen);
    await waitFor(() => expect(screenText()).toContain(tr('earnings.rating', { ns: 'driver' })));

    const ratingButton = getButton(tr('earnings.see_reviews', { ns: 'driver' }));
    const metricsButton = getButton(tr('earnings.more_metrics', { ns: 'driver' }));
    const row = ratingButton.parentElement!;
    expect(metricsButton.parentElement).toBe(row);

    // A Card is a <section>; it is the only child of each Pressable.
    expect(row.style.flexDirection).toBe('row');
    for (const button of [ratingButton, metricsButton]) {
      const card = button.firstElementChild as HTMLElement;
      expect(card.tagName).toBe('SECTION');
      expect(card.style.flexGrow).toBe('1');
      expect(['0%', '0px', '0']).not.toContain(card.style.flexBasis);
    }
  });

  it('9: "Semana" shows Monday to Sunday, in a chart no wider than its card', async () => {
    // jsdom reports a 0-wide window; a 390-point phone, like an iPhone 15.
    const phoneWidth = 390;
    const realGet = Dimensions.get.bind(Dimensions);
    const dims = vi.spyOn(Dimensions, 'get').mockImplementation((dim) => ({ ...realGet(dim), width: phoneWidth }));

    await renderScreen(EarningsScreen);
    await waitFor(() => expect(screenText()).toContain(tr('earnings.hourly_activity', { ns: 'driver' })));
    await press(periodTab(tr('earnings.week', { ns: 'driver' })));

    const svg = await waitForChart();
    const labels = Array.from(svg.querySelectorAll('text')).map((t) => t.textContent);
    expect(labels).toContain('CUP');
    for (const day of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) {
      expect(labels).toContain(tr(`earnings.weekday_${day}`, { ns: 'driver' }));
    }
    expect(svg.querySelectorAll('rect')).toHaveLength(7);

    // The card's inner width: the phone less the tab's gutter (20 each side),
    // the card's padding (12 each side) and its border (1 each side).
    const cardInner = phoneWidth - 2 * SCREEN_GUTTER - 2 * 12 - 2 * 1;
    const svgWidth = Number(svg.getAttribute('width'));
    expect(svgWidth).toBeGreaterThan(0);
    expect(svgWidth).toBeLessThanOrEqual(cardInner);
    for (const line of Array.from(svg.querySelectorAll('line'))) {
      expect(Number(line.getAttribute('x2'))).toBeLessThanOrEqual(svgWidth);
    }
    for (const rect of Array.from(svg.querySelectorAll('rect'))) {
      expect(Number(rect.getAttribute('x')) + Number(rect.getAttribute('width'))).toBeLessThanOrEqual(svgWidth);
    }
    dims.mockRestore();
  });

  // TG-36: trips that could not be read said "Te quedan 0 CUP" and "Aún sin ganancias hoy".
  it('says the trips could not be read, not that there were none, and reads them again', async () => {
    backend.onPath('/rest/v1/rides', () => json({ code: '57014', message: 'timeout' }, { status: 500 }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await renderScreen(EarningsScreen);
    await waitFor(() => expect(screenText()).toContain(tr('earnings.load_error', { ns: 'driver' })));
    expect(screenText()).toContain('Te quedan—');
    expect(screenText()).not.toContain('0 CUP');
    expect(screenText()).not.toContain(tr('earnings.no_earnings_today_title', { ns: 'driver' }));

    answerRides([todaysTrip()]);
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('Te quedan1,700 CUP'));
  });

  it('a subsidy that could not be read: the day has a dash in the chart, and the goal says it is not known', async () => {
    await AsyncStorage.setItem('@tricigo/earnings_goal', '1000');
    answerRides([{ ...todaysTrip(), discount_amount_cup: 200, shared_ride_discount_cup: 0 }]);
    backend.onPath('/rest/v1/ledger_transactions', () => json({ code: '57014', message: 'timeout' }, { status: 500 }));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderScreen(EarningsScreen);
    await waitFor(() => expect(screenText()).toContain('No se pudo leer / 1,000 CUP'));
    expect(screenText()).not.toContain('de la meta');
    expect(screenText()).not.toContain('1,700');

    await press(periodTab(tr('earnings.week', { ns: 'driver' })));
    const svg = await waitForChart();
    expect(svg.querySelectorAll('rect')).toHaveLength(6);
    expect(Array.from(svg.querySelectorAll('text')).map((t) => t.textContent)).toContain('—');
  });

  it('11: the day goal shows under "Hoy" and not under "Semana"', async () => {
    await renderScreen(EarningsScreen);
    const goal = tr('earnings.set_goal', { ns: 'driver' });
    await waitFor(() => expect(queryAllButtons(goal)).toHaveLength(1));

    await press(periodTab(tr('earnings.week', { ns: 'driver' })));
    await waitForChart();
    expect(screenText()).toContain('Te quedan');
    expect(queryAllButtons(goal)).toHaveLength(0);
    expect(screenText()).not.toContain(goal);

    await press(periodTab(tr('earnings.today', { ns: 'driver' })));
    await waitFor(() => expect(queryAllButtons(goal)).toHaveLength(1));
  });
});
