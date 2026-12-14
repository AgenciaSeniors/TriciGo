// ============================================================
// Panel: drivers who cancel rides (app/driver-cancellations/page.tsx, 00726, TG-64).
// Marketing reads the totals, the reasons and the driver's text, without actions; an operator
// sees "Quitar pausa" and "Marcar revisada" and sends the review.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canOpenPanelPath } from '@tricigo/utils/adminPanelAccess';
import { press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const panel = vi.hoisted(() => ({ role: 'marketing' as string }));

vi.mock('@/lib/panelRole', () => ({
  usePanelRole: () => ({ role: panel.role, loading: false }),
}));

import DriverCancellationsPage from '@/app/driver-cancellations/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

function Page() {
  return (
    <AdminToastProvider>
      <DriverCancellationsPage />
    </AdminToastProvider>
  );
}

const future = new Date(Date.now() + 3_600_000).toISOString();

const summary = {
  days: 30,
  rides: { requested: 40, accepted: 20, completed: 10, canceled_by_driver: 5,
           canceled_by_rider_after_accept: 2, canceled_by_rider_searching: 9 },
  cancellations: { total: 5, counted: 2, paused: 2, pending_review: 1, with_note: 1, drivers: 4 },
  by_reason: [{ reason_code: 'too_far', count: 3 }, { reason_code: 'other', count: 2 }],
  by_status: [{ from_status: 'accepted', count: 5 }],
  by_kind: [{ kind: 'counted', count: 2 }],
  top_drivers: [{ driver_profile_id: 'dp-1', driver_name: 'Conductor Uno', cancellations: 2, accepted: 3, completed: 1 }],
};

const rows = [
  { id: 'dc-1', created_at: '2026-12-05T15:00:00Z', ride_id: 'r-1', driver_profile_id: 'dp-1', driver_name: 'Conductor Uno',
    service_type: 'moto_standard', reason_code: 'other', note: 'Se me pinchó la goma', from_status: 'driver_en_route',
    seconds_since_accept: 600, distance_to_pickup_m: 2100, kind: 'counted', counted: true, strike: 3,
    pause_minutes: 1440, pause_until: future, needs_review: true, review_reason: 'repeat',
    reviewed_at: null, review_note: null, total_count: 1 },
];

let backend: FakeSupabase;
const reviews: unknown[] = [];

beforeEach(() => {
  reviews.length = 0;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/admin_driver_cancellation_summary', () => json(summary));
  backend.onPath('/rest/v1/rpc/admin_driver_cancellations', () => json(rows));
  backend.onPath('/rest/v1/rpc/ops_review_driver_cancellation', (req) => {
    reviews.push(req.body);
    return json({ ok: true, pause_lifted: true });
  });
});

describe('panel: driver cancellations', () => {
  it('marketing and operators may open the page', () => {
    expect(canOpenPanelPath('marketing', '/driver-cancellations')).toBe(true);
    expect(canOpenPanelPath('operator', '/driver-cancellations')).toBe(true);
    expect(canOpenPanelPath('admin', '/driver-cancellations')).toBe(true);
  });

  it('marketing reads the totals, the reasons and the text, with no actions', async () => {
    panel.role = 'marketing';
    await renderScreen(Page);
    await waitFor(() => expect(screenText()).toContain('Se me pinchó la goma'));
    const text = screenText();
    expect(text).toContain('Cancelados por conductores');
    expect(text).toContain('25 % de 20 viajes aceptados');
    expect(text).toContain('La recogida está muy lejos');
    expect(text).toContain('3 o más en la semana');
    expect(queryAllButtons('Quitar pausa')).toHaveLength(0);
    expect(queryAllButtons('Marcar revisada')).toHaveLength(0);
  });

  it('an operator lifts the pause', async () => {
    panel.role = 'operator';
    await renderScreen(Page);
    await waitFor(() => expect(screenText()).toContain('Se me pinchó la goma'));
    // The table and its card view (for narrow screens) both draw the row.
    await press(queryAllButtons('Quitar pausa')[0]!);
    await waitFor(() => expect(reviews).toHaveLength(1));
    expect(reviews[0]).toEqual({ p_id: 'dc-1', p_lift_pause: true, p_note: null });
  });

  it('asks for the period and the reason it shows', async () => {
    panel.role = 'admin';
    await renderScreen(Page);
    await waitFor(() => expect(screenText()).toContain('Se me pinchó la goma'));
    const req = backend.requests.find((r) => r.path.endsWith('/rpc/admin_driver_cancellations'));
    expect(req?.body).toMatchObject({ p_days: 30, p_reason: null, p_needs_review: null, p_limit: 200 });
  });
});
