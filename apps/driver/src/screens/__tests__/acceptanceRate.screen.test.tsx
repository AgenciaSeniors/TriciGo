// ============================================================
// The driver's acceptance rate (00853): a dash while he has too few offers to tell, never a made-up
// 0 % or 100 %, in Perfil, Mi desempeño and Ganancias. The 30-day chart and the weekly notice of Mi
// desempeño read his offers, not his rides, and leave an empty place on a day without offers.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { PerformanceMetricsSection, type DriverStats } from '@/components/earnings/PerformanceMetricsSection';
import ProfileScreen from '../../../app/(tabs)/profile';
import PerformanceScreen from '../../../app/profile/performance';

const USER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor Prueba',
  role: 'driver', level: 'bronce', is_active: true, email: null, avatar_url: null,
};
const profile = (acceptance_rate: number | null) => ({
  id: 'driver-1', user_id: USER.id, status: 'approved', is_online: false, rating_avg: 4.8, match_score: 50,
  total_rides: 3, total_rides_completed: 3, total_rides_offered: 12, acceptance_rate,
});
const t = (key: string, options: Record<string, unknown> = {}) => tr(key, { ...options, ns: 'driver' });

let backend: FakeSupabase;
/** The 30 days of get_driver_acceptance_trend: [accepted, counted] of the last ones. */
let lastDays: [number, number][];

/** The text of the card with that label. */
function cardText(label: string): string {
  const el = Array.from(document.querySelectorAll<HTMLElement>('*')).find((n) => !n.children.length && n.textContent === label);
  if (!el) throw new Error(`no "${label}" on the screen: «${screenText()}»`);
  return el.parentElement!.textContent!.replace(label, '');
}
/** The bars of the chart with that title: their height in points, or null for an empty place. */
function bars(title: string): (number | null)[] {
  const el = Array.from(document.querySelectorAll<HTMLElement>('*')).find((n) => !n.children.length && n.textContent === title)!;
  return Array.from(el.nextElementSibling!.children).map((bar) => {
    const style = getComputedStyle(bar);
    return /transparent|rgba\(0, 0, 0, 0\)/.test(style.backgroundColor) ? null : parseFloat(style.height);
  });
}

async function open(Screen: typeof ProfileScreen, rate: number | null) {
  backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [profile(rate)]));
  useAuthStore.getState().setUser(USER as never);
  await backend.signIn(USER as never);
  useDriverStore.setState({ profile: profile(rate) as never });
  await renderScreen(Screen);
}

beforeEach(() => {
  lastDays = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_driver_acceptance_trend', () => json(
    [...Array<[number, number]>(30 - lastDays.length).fill([0, 0]), ...lastDays]
      .map(([accepted_count, counted_count], i) => ({ day: `day ${i}`, accepted_count, counted_count })),
  ));
});

describe('Perfil', () => {
  it.each([[null, '—'], [72.4, '72%'], [0, '0%']])('with a rate of %s it says %s', async (rate, shown) => {
    await open(ProfileScreen, rate);
    await waitFor(() => expect(cardText(t('profile.acceptance_rate'))).toBe(shown));
  });
});

describe('Mi desempeño', () => {
  it('says why there is a dash', async () => {
    await open(PerformanceScreen, null);
    await waitFor(() => expect(cardText(t('performance.acceptance_label'))).toBe(`—${t('performance.acceptance_hint_few')}`));
  });

  it('shows the rate and says that the rides another driver took are not in it', async () => {
    await open(PerformanceScreen, 72.4);
    await waitFor(() => expect(cardText(t('performance.acceptance_label'))).toBe(`72%${t('performance.acceptance_hint')}`));
  });

  it('draws the days with offers and leaves the others empty', async () => {
    lastDays = [[1, 2], [0, 0], [0, 3], [2, 2]];
    await open(PerformanceScreen, 42.9);
    await waitFor(() => expect(screenText()).toContain(t('performance.trend_acceptance')));
    // A day he let them all expire keeps its 2-point mark; a day without offers has none.
    expect(bars(t('performance.trend_acceptance')).slice(-5)).toEqual([null, 24, null, 2, 48]);
  });

  it.each(['without offers in the 30 days', 'while the function is not in the database'])('shows no chart %s', async (when) => {
    let asked = false;
    if (when.startsWith('while')) {
      backend.onPath('/rest/v1/rpc/get_driver_acceptance_trend', () => {
        asked = true;
        return json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 });
      });
    }
    await open(PerformanceScreen, null);
    await waitFor(() => expect(screenText()).toContain(t('performance.acceptance_label')));
    expect(asked).toBe(when.startsWith('while'));
    expect(screenText()).not.toContain(t('performance.trend_acceptance'));
  });

  it('reads the chart again when he comes back, and keeps it if that read fails', async () => {
    lastDays = [[1, 2]];
    await open(PerformanceScreen, 50);
    const shown = () => bars(t('performance.trend_acceptance')).slice(-1);
    await waitFor(() => expect(shown()).toEqual([24]));
    lastDays = [[2, 2]];
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(shown()).toEqual([48]));
    let failed = 0;
    backend.onPath('/rest/v1/rpc/get_driver_acceptance_trend', () => { failed += 1; return json({ code: '57014', message: 'timeout' }, { status: 500 }); });
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(failed).toBeGreaterThan(0));
    expect(shown()).toEqual([48]);
  });

  it('tells him when it fell this week, in points', async () => {
    lastDays = [[8, 10], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [5, 10], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]];
    await open(PerformanceScreen, 65);
    await waitFor(() => expect(screenText()).toContain(t('performance.alert_acceptance_title', { points: 30 })));
    expect(screenText()).toContain(t('performance.alert_acceptance_body'));
  });
});

describe('Ganancias', () => {
  const stats = (acceptanceRate: number | null): DriverStats => ({
    acceptanceRate, cancellationRate: 0, completionRate: 1, ridesThisWeek: 1, ridesThisMonth: 1, avgResponseTimeS: 12, matchScore: 50,
  });
  it('shows a dash, and a screen reader hears why', async () => {
    await renderScreen(() => <PerformanceMetricsSection stats={stats(null)} />);
    expect(cardText(t('earnings.acceptance_rate'))).toBe('—');
    expect(document.querySelector(`[aria-label="${t('earnings.acceptance_rate')}: ${t('performance.acceptance_hint_few')}"]`)).not.toBeNull();
  });
  it('shows the rate', async () => {
    await renderScreen(() => <PerformanceMetricsSection stats={stats(0.724)} />);
    expect(cardText(t('earnings.acceptance_rate'))).toBe('72%');
    expect(document.querySelector(`[aria-label="${t('earnings.acceptance_rate')}: 72%"]`)).not.toBeNull();
  });
});
