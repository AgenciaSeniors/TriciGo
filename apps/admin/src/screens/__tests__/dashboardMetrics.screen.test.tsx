import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, flush, getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import * as serverClock from '@tricigo/api/serverClock';
import Earnings from '@/app/earnings/page';
import Pulse from '@/app/launch-pulse/page';
// This is intentionally the real module: replacing it hid cross-day cache reuse.
import { getDashboardMetricsShared } from '@/lib/dashboardMetrics';

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));

let backend: FakeSupabase;
let clock: number;
let commission: number;
let online: number;
let failOnline: boolean;

beforeEach(() => {
  commission = 235; online = 19; failOnline = false;
  vi.spyOn(serverClock, 'serverNowMs').mockImplementation(() => clock);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/get_admin_dashboard_metrics', () => failOnline
    ? json({ message: 'Operational snapshot unavailable' }, { status: 503 })
    : json([{ commission_today: commission, online_with_signal: online }]));
  backend.onPath('/rest/v1/rpc/ops_vehicles_to_review', () => json(0));
  backend.onPath('/rest/v1/rpc/get_platform_earnings', () => json([{
    platform_balance: 981, earnings_today: 888, earnings_this_week: 834,
    earnings_this_month: 1456, commission_rate: 0.15,
  }]));
  backend.onPath('/rest/v1/rpc/get_top_drivers', () => json([]));
  backend.onPath('/rest/v1/rpc/admin_launch_pulse', () => json({
    generated_at: new Date(clock).toISOString(), timezone: 'America/Santo_Domingo', online_since: null,
    now: { users: 10, users_with_push: 3, users_opted_in: 0, drivers_approved: 4,
      drivers_approved_with_push: 1, drivers_pending: 0, drivers_under_review: 0, drivers_online_now: 97 },
    weeks: [{ week_start: '2026-12-14', is_current: false, requests: 1, riders_requesting: 1,
      completed: 1, riders_completed: 1, accepted_canceled: 0, offered_not_accepted: 0, no_offer: 0,
      open: 0, hours_measured: 0, online_avg: null, online_avg_day: null, online_avg_night: null,
      hours_nobody_pct: null, drivers_seen_online: 0, signups: 1, rider_signups: 1, driver_signups: 0,
      drivers_approved: 0, coded_signups: 0, signups_with_push: 0, marketing_opt_ins: 0,
      referrals_created: 0, referrals_rewarded: 0 }],
  }));
});

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const reads = (name = 'get_admin_dashboard_metrics') => backend.requests.filter(request => request.path.startsWith(`/rest/v1/rpc/${name}`)).length;
const dailyCard = () => Array.from(document.querySelectorAll('.admin-card')).find(element =>
  Array.from(element.querySelectorAll('p')).some(p => p.textContent === 'Comisión de hoy'));
const onlineCard = () => Array.from(document.querySelectorAll('span')).find(element =>
  element.textContent === 'En línea ahora, todos los perfiles')?.parentElement;
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });

describe('Earnings with the real shared dashboard cache (B1)', () => {
  it.each(['2026-01-15T04:59:59Z', '2026-12-15T03:59:59Z'])(
    'does not reuse yesterday after warming the cache at %s', async beforeMidnight => {
      clock = Date.parse(beforeMidnight);
      await getDashboardMetricsShared(0);
      expect(reads()).toBe(1);
      clock += 2000;
      commission = 0;
      await renderScreen(Earnings);
      await flush();
      expect(dailyCard()?.textContent).toContain('0 CUP');
      expect(dailyCard()?.textContent).not.toContain('235 CUP');
      expect(reads()).toBe(2);
      expect((await getDashboardMetricsShared()).commission_today).toBe(0);
      expect(reads()).toBe(2);
    },
  );

  it('refreshes an already mounted card at midnight without waiting for the 30-second poll', async () => {
    clock = Date.parse('2026-12-16T03:59:59Z');
    await getDashboardMetricsShared(0);
    fakeTimers();
    await renderScreen(Earnings);
    await flush();
    expect(dailyCard()?.textContent).toContain('235 CUP');
    clock += 2000;
    commission = 0;
    await advance(2000);
    expect(dailyCard()?.textContent).toContain('0 CUP');
    expect(dailyCard()?.textContent).not.toContain('235 CUP');
    expect(reads()).toBe(2);
  });

  it('keeps a previous-day response in flight from overwriting the newer day', async () => {
    clock = Date.parse('2026-12-17T03:59:59Z');
    failOnline = true;
    await expect(getDashboardMetricsShared(0)).rejects.toMatchObject({ message: 'Operational snapshot unavailable' });
    failOnline = false;
    const initialReads = reads();
    let release!: () => void;
    backend.onPath('/rest/v1/rpc/get_admin_dashboard_metrics', () => reads() === initialReads + 1
      ? new Promise<Response>(resolve => { release = () => resolve(json([{ commission_today: 235, online_with_signal: 19 }])); })
      : json([{ commission_today: 0, online_with_signal: 27 }]));
    fakeTimers();
    await renderScreen(Earnings);
    await flush();
    expect(release).toBeTypeOf('function');
    try {
      clock += 2000;
      await advance(2000);
      expect(reads()).toBe(initialReads + 2);
      expect(dailyCard()?.textContent).toContain('0 CUP');
    } finally {
      release();
      await flush();
    }
    expect(dailyCard()?.textContent).toContain('0 CUP');
    expect(dailyCard()?.textContent).not.toContain('235 CUP');
    expect((await getDashboardMetricsShared()).commission_today).toBe(0);
  });
});

describe('Pulse operational reload with the real dashboard cache (R1)', () => {
  it('refreshes online counts with the selected weeks even inside the cache lifetime', async () => {
    clock = Date.parse('2026-12-18T12:00:00Z');
    // Start from a known cache entry even when running against the old single-key module.
    await getDashboardMetricsShared(0);
    await renderScreen(Pulse);
    await flush();
    expect(onlineCard()?.textContent).toContain('19');
    const initialReads = reads();
    online = 27;
    await press(getButton('4 semanas'));
    expect(reads('admin_launch_pulse')).toBe(2);
    expect(reads()).toBe(initialReads + 1);
    expect(onlineCard()?.textContent).toContain('27');
    expect(onlineCard()?.textContent).not.toContain('19');
  });

  it('retries a failed first online read when reloading the same period', async () => {
    clock = Date.parse('2026-12-19T12:00:00Z');
    // Expire earlier tests' entries without mocking the shared module.
    await getDashboardMetricsShared(0);
    // An explicit fresh failure removes this entry from the shared cache.
    failOnline = true;
    await expect(getDashboardMetricsShared(0)).rejects.toMatchObject({ message: 'Operational snapshot unavailable' });
    await renderScreen(Pulse);
    await flush();
    expect(onlineCard()?.textContent).toContain('No disponible');
    const initialReads = reads();
    failOnline = false;
    online = 27;
    await press(getButton('8 semanas'));
    expect(reads()).toBe(initialReads + 1);
    expect(onlineCard()?.textContent).toContain('27');
  });
});
