import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LaunchPulse, LaunchPulseWeek } from '@tricigo/api';
import { flush, getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import Pulse from '@/app/launch-pulse/page';
import { deferred } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'admin', loading: false }));
const writeCsv = vi.hoisted(() => vi.fn());
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => panel }));
vi.mock('@/lib/exportCsv', () => ({ exportToCsv: writeCsv }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

function snapshot(signups: number) {
  const completed: LaunchPulseWeek = {
    week_start: '2026-12-07', is_current: false, requests: 10, riders_requesting: 8,
    completed: 5, riders_completed: 4, accepted_canceled: 1, offered_not_accepted: 2,
    no_offer: 1, open: 1, hours_measured: 0, online_avg: null, online_avg_day: null,
    online_avg_night: null, hours_nobody_pct: null, drivers_seen_online: 0,
    signups, rider_signups: signups - 2, driver_signups: 2, drivers_approved: 2,
    coded_signups: 1, signups_with_push: 3, marketing_opt_ins: 0,
    referrals_created: 0, referrals_rewarded: 0,
  };
  return json({
    generated_at: '2026-12-15T12:00:00Z', timezone: 'America/Havana', online_since: '2026-12-14T12:00:00Z',
    now: {
      users: 500, users_with_push: 3, users_opted_in: 8, drivers_approved: 40,
      drivers_approved_with_push: 1, drivers_pending: 2, drivers_under_review: 1, drivers_online_now: 0,
    },
    weeks: [
      { ...completed, week_start: '2026-12-14', is_current: true, signups: 77, rider_signups: 75,
        hours_measured: 1, online_avg: 0, hours_nobody_pct: 100 },
      completed,
    ],
  } satisfies LaunchPulse);
}

function unavailable() {
  return json({ code: '57014', message: 'Pulse unavailable' }, { status: 500 });
}

const exportButton = () => getButton('Exportar CSV') as HTMLButtonElement;
const total = () => Array.from(document.querySelectorAll('.admin-card'))
  .find(el => !el.querySelector('.admin-card') && el.textContent?.includes('Registros totales'))?.textContent;

// Resolve an older four-week request only after the twelve-week read has settled.
async function selectWeeks(failLatest = false) {
  const backend = installFakeSupabase();
  const old = deferred();
  const reads: unknown[] = [];
  backend.onPath('/rest/v1/rpc/get_admin_dashboard_metrics', () => json([{ online_with_signal: 0 }]));
  backend.onPath('/rest/v1/rpc/ops_vehicles_to_review', () => json(0));
  backend.onPath('/rest/v1/rpc/admin_launch_pulse', req => {
    reads.push(req.body);
    if (reads.length === 1) return snapshot(108);
    if (reads.length === 2) return old.promise;
    if (reads.length === 3 && failLatest) return unavailable();
    return snapshot(312);
  });
  await renderScreen(Pulse);
  await waitFor(() => expect(total()).toContain('108'));
  expect(exportButton().disabled).toBe(false);
  await press(getButton('4 semanas'));
  expect(exportButton().disabled).toBe(true);
  await press(getButton('12 semanas'));
  expect(reads).toEqual([{ p_weeks: 8 }, { p_weeks: 4 }, { p_weeks: 12 }]);
  return { old, reads };
}

async function checkExport() {
  expect(getButton('12 semanas').getAttribute('aria-pressed')).toBe('true');
  expect(total()).toContain('312');
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await press(exportButton());
  expect(writeCsv).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({
      week_start: '2026-12-14', is_current: 'Sí', signups: 77, online_avg: 0, drivers_seen_online: 0,
    }),
    expect.objectContaining({
      week_start: '2026-12-07', is_current: 'No', signups: 312, online_avg: '', drivers_seen_online: '',
    }),
  ], expect.any(Array), 'pulso-lanzamiento');
}

describe.each(['super_admin', 'admin', 'operator', 'marketing'])('weekly pulse for %s', role => {
  beforeEach(() => {
    panel.role = role;
    writeCsv.mockClear();
  });

  it.each(['success', 'failure'])('keeps the selected week totals and CSV after a late %s', async outcome => {
    const { old } = await selectWeeks();
    await waitFor(() => expect(total()).toContain('312'));
    old.release(outcome === 'success' ? snapshot(204) : unavailable());
    await flush();
    await checkExport();
  });

  it('keeps a failed selection unavailable until its own retry succeeds', async () => {
    const { old, reads } = await selectWeeks(true);
    await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    old.release(snapshot(204));
    await flush();
    expect(exportButton().disabled).toBe(true);
    expect(total()).toBeUndefined();
    await press(getButton('Reintentar'));
    expect(reads.slice(3)).toEqual([{ p_weeks: 12 }]);
    await checkExport();
  });
});
