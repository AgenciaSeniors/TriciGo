import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { i18n } from '@tricigo/i18n';
import * as serverClock from '@tricigo/api/serverClock';
import Earnings from '@/app/earnings/page';
import Pulse from '@/app/launch-pulse/page';

vi.setConfig({ testTimeout: 60_000 });
const panel = vi.hoisted(() => ({ role: 'admin' as string | null, loading: false }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: panel.loading || panel.role === null }) }));
vi.mock('@/lib/dashboardMetrics', async () => {
  const { adminService } = await import('@tricigo/api/services/admin');
  return { getDashboardMetricsShared: () => adminService.getDashboardMetrics() };
});

const today = { commission_today: 235, online_with_signal: 19 };
const earnings = {
  platform_balance: 981, earnings_today: 888, earnings_this_week: 834,
  earnings_this_month: 1456, commission_rate: 0.15,
};
const week = {
  week_start: '2026-12-07', is_current: false, requests: 10, riders_requesting: 8,
  completed: 5, riders_completed: 4, accepted_canceled: 1, offered_not_accepted: 2,
  no_offer: 1, open: 1, hours_measured: 0, online_avg: null, online_avg_day: null,
  online_avg_night: null, hours_nobody_pct: null, drivers_seen_online: 0,
  signups: 244, rider_signups: 201, driver_signups: 31, drivers_approved: 2,
  coded_signups: 1, signups_with_push: 3, marketing_opt_ins: 0,
  referrals_created: 0, referrals_rewarded: 0,
};
const now = {
  users: 10, users_with_push: 3, users_opted_in: 8, drivers_approved: 4,
  drivers_approved_with_push: 1, drivers_pending: 2, drivers_under_review: 1,
  drivers_online_now: 97,
};
let backend: FakeSupabase;
let rankFailure: boolean;
let currentNow = now;
let clock: number;

beforeEach(() => {
  clock = Date.parse('2026-12-15T04:00:00Z');
  vi.spyOn(serverClock, 'serverNowMs').mockImplementation(() => clock);
  panel.role = 'admin';
  panel.loading = false;
  rankFailure = false;
  currentNow = now;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/get_platform_earnings', () => json([earnings]));
  backend.onPath('/rest/v1/rpc/get_admin_dashboard_metrics', () => json([today]));
  backend.onPath('/rest/v1/rpc/ops_vehicles_to_review', () => json(0));
  backend.onPath('/rest/v1/rpc/get_top_drivers', () => rankFailure
    ? json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 })
    : json([{ driver_id: 'driver-test', driver_name: 'Fixture Driver', rides_count: 11, rating: 4.8, revenue: 1703 }]));
  backend.onPath('/rest/v1/rpc/admin_launch_pulse', () => json({
    generated_at: '2026-12-15T04:00:00Z', timezone: 'America/Santo_Domingo', online_since: null,
    now: currentNow, weeks: [{ ...week, week_start: '2026-12-14', is_current: true, signups: 999, rider_signups: 888, driver_signups: 777 }, week],
  }));
});

afterEach(() => vi.restoreAllMocks());

function card(label: string): HTMLElement | null {
  return Array.from(document.querySelectorAll<HTMLElement>('.admin-card')).find((el) =>
    !el.querySelector('.admin-card') && Array.from(el.querySelectorAll('p')).some((p) => p.textContent === label)) ?? null;
}

describe('coherent Earnings metrics', () => {
  it('uses Home commission today, preserves the eight-date amount, and labels every amount in CUP', async () => {
    await renderScreen(Earnings);
    await waitFor(() => expect(screenText()).toContain('Desde el 08/12'), 20_000);
    expect(card('Comisión de hoy')?.textContent).toContain('235 CUP');
    expect(card('Desde el 08/12')?.textContent).toContain('834 CUP');
    expect(card('Comisión de este mes')?.textContent).toContain('1,456 CUP');
    expect(card('Saldo de la plataforma')?.textContent).toContain('981 CUP');
    expect(screenText()).not.toMatch(/Esta semana|7 días|TriciCoin|\bTC\b/);
    expect(screenText()).toContain('Facturación histórica en CUP');
    expect(screenText()).toContain('1,703 CUP');
    expect(screenText()).toContain('4.8');
    expect(document.querySelector('a[href="/drivers/driver-test"]')?.textContent).toContain('Fixture Driver');
  });

  it('keeps commissions visible when the independent ranking fails and retries the ranking', async () => {
    rankFailure = true;
    await renderScreen(Earnings);
    await waitFor(() => expect(screenText()).toContain('Error del servidor. Intenta más tarde.'), 20_000);
    expect(card('Comisión de hoy')?.textContent).toContain('235 CUP');
    expect(screenText()).not.toContain('Sin datos de conductores');
    rankFailure = false;
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('Fixture Driver'), 20_000);
  });

  // Eduardo, 23/12: the screen reader announces only the page's error. With
  // every read down, the page's notice is read and the ranking's box is not;
  // with only the ranking down, its box is the one notice and is read.
  // Both say the same since TG-390 (the server's words are not shown), so the heading of the ranking
  // tells which one is which.
  const DOWN = 'Error del servidor. Intenta más tarde.';
  const rankingHeading = () => Array.from(document.querySelectorAll('h2')).find((h) => h.textContent === i18n.t('admin:earnings.top_drivers_title'))!;
  const afterRanking = (el: Element) => Boolean(rankingHeading().compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  const rankingSaysIt = () => screenText().slice(screenText().indexOf(rankingHeading().textContent!)).includes(DOWN);

  it('announces an outage once: the page notice, not the ranking box too', async () => {
    const down = () => json({ code: '57014', message: 'Servicio caído' }, { status: 500 });
    backend.onPath('/rest/v1/rpc/get_platform_earnings', down);
    backend.onPath('/rest/v1/rpc/get_admin_dashboard_metrics', down);
    rankFailure = true;
    await renderScreen(Earnings);
    await waitFor(() => expect(rankingSaysIt()).toBe(true), 20_000);
    await waitFor(() => expect(document.querySelectorAll('[role="alert"]').length).toBeGreaterThan(0), 20_000);
    const alerts = Array.from(document.querySelectorAll('[role="alert"]'));
    expect(alerts).toHaveLength(1);
    expect(afterRanking(alerts[0]!)).toBe(false);
  });

  it('still announces the ranking box when it is the only error', async () => {
    rankFailure = true;
    await renderScreen(Earnings);
    await waitFor(() => expect(rankingSaysIt()).toBe(true), 20_000);
    const alerts = Array.from(document.querySelectorAll('[role="alert"]'));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.textContent).toContain(DOWN);
    expect(afterRanking(alerts[0]!)).toBe(true);
  });

  it.each([null, 'operator', 'marketing'])('does not start admin money reads for role %s', async (role) => {
    panel.role = role;
    await renderScreen(Earnings);
    expect(backend.requests.filter((r) => /get_platform_earnings|get_top_drivers|get_admin_dashboard_metrics/.test(r.path))).toEqual([]);
  });

  it('does not start money reads while an existing admin role is still resolving', async () => {
    panel.loading = true;
    await renderScreen(Earnings);
    expect(backend.requests.filter((r) => /get_platform_earnings|get_top_drivers|get_admin_dashboard_metrics/.test(r.path))).toEqual([]);
  });

  it('refreshes the whole selection when an earnings response crosses Havana midnight', async () => {
    let release: (() => void) | undefined;
    let calls = 0;
    backend.onPath('/rest/v1/rpc/get_platform_earnings', () => {
      if (++calls > 1) return json([{ ...earnings, earnings_this_week: 941 }]);
      return new Promise(resolve => { release = () => resolve(json([earnings])); });
    });
    await renderScreen(Earnings);
    await waitFor(() => expect(release).toBeTypeOf('function'));
    clock = Date.parse('2026-12-16T04:00:00Z');
    release!();
    await waitFor(() => expect(card('Desde el 09/12')?.textContent).toContain('941 CUP'));
    expect(screenText()).not.toContain('834 CUP');
    expect(calls).toBe(2);
  });

  it('keeps missing daily commission unavailable instead of using a different amount', async () => {
    backend.onPath('/rest/v1/rpc/get_admin_dashboard_metrics', () => json([{ ...today, commission_today: null }]));
    await renderScreen(Earnings);
    await waitFor(() => expect(card('Desde el 08/12')?.textContent).toContain('834 CUP'));
    expect(card('Comisión de hoy')?.textContent).toContain('No disponible');
    expect(screenText()).not.toContain('888 CUP');
  });

  it.each([{ language: 'en', todayLabel: 'Commission today' }, { language: 'pt', todayLabel: 'Comissão de hoje' }])(
    'renders translated earnings in $language without Spanish defaults', async ({ language, todayLabel }) => {
      await i18n.changeLanguage(language);
      await renderScreen(Earnings);
      await waitFor(() => expect(card(todayLabel)?.textContent).toContain('235 CUP'), 20_000);
      expect(screenText()).not.toContain('earnings.');
      expect(screenText()).not.toContain('Facturación histórica en CUP');
      expect(screenText()).not.toContain('No disponible');
    },
  );
});

describe('Pulse metric populations', () => {
  it('shows total signups as a sibling KPI, current registered-device fractions, and operational online count', async () => {
    await renderScreen(Pulse);
    await waitFor(() => expect(card('Registros totales')?.textContent).toContain('244'), 20_000);
    expect(card('Pasajeros nuevos')?.textContent).toContain('201');
    expect(card('Pasajeros nuevos')?.textContent).not.toContain('244');
    expect(card('Choferes nuevos')?.textContent).toContain('31');
    expect(screenText()).toContain('3 / 10');
    expect(screenText()).toContain('1 / 4');
    expect(screenText()).toContain('30%');
    expect(screenText()).toContain('25%');
    const online = Array.from(document.querySelectorAll('span')).find((s) => s.textContent === 'En línea ahora, todos los perfiles')?.parentElement;
    expect(online?.textContent).toContain('19');
    expect(online?.textContent).not.toContain('97');
    expect(screenText()).toContain('Comparación de aceptaciones no disponible');
  });

  it('renders empty registered-device populations as unavailable rather than zero percent', async () => {
    currentNow = { ...now, users: 0, users_with_push: 0, drivers_approved: 0, drivers_approved_with_push: 0 };
    await renderScreen(Pulse);
    await waitFor(() => expect(screenText()).toContain('0 / 0'), 20_000);
    const section = Array.from(document.querySelectorAll('section')).find((s) => s.textContent?.includes('Registro actual de dispositivos'));
    expect(section?.textContent).toContain('No disponible');
    expect(section?.textContent).not.toContain('0%');
  });

  it('does not replace missing daytime or nighttime measurements with zero', async () => {
    backend.onPath('/rest/v1/rpc/admin_launch_pulse', () => json({
      generated_at: '2026-12-15T04:00:00Z', timezone: 'America/Santo_Domingo', online_since: null,
      now, weeks: [{ ...week, hours_measured: 1, online_avg: 2 }],
    }));
    await renderScreen(Pulse);
    await waitFor(() => expect(card('En línea por hora')?.textContent).toContain('día No disponible'));
    expect(card('En línea por hora')?.textContent).toContain('noche No disponible');
    expect(card('En línea por hora')?.textContent).not.toMatch(/día 0|noche 0/);
  });
});
