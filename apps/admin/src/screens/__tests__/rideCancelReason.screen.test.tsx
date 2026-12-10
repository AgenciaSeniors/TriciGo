// ============================================================
// Panel pages that show why a ride was canceled (TG-98): the ride detail an
// admin sees, the read-only detail marketing sees, and the rides list. They
// printed rides.cancellation_reason as stored, so a search the server
// canceled read "searching_abandoned" ("Sistema · searching_abandoned" in the
// list and the read-only detail).
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/rides',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const panel = vi.hoisted(() => ({ role: 'super_admin' as string }));

vi.mock('@/lib/panelRole', () => ({
  usePanelRole: () => ({ role: panel.role, loading: false }),
}));

import RideDetailPage from '@/app/rides/[id]/page';
import RidesPage from '@/app/rides/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

function withToasts(Page: () => ReactNode) {
  return function Wrapped() {
    return (
      <AdminToastProvider>
        <Page />
      </AdminToastProvider>
    );
  };
}

function canceledRide(reason: string | null, extra: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID,
    customer_id: CUSTOMER_ID,
    driver_id: null,
    status: 'canceled',
    service_type: 'triciclo_basico',
    ride_mode: 'passenger',
    payment_method: 'cash',
    pickup_address: 'Capitolio, Centro Habana',
    dropoff_address: 'Hotel Nacional, Vedado',
    estimated_fare_cup: 1250,
    final_fare_cup: null,
    estimated_distance_m: 2600,
    actual_distance_m: null,
    estimated_duration_s: 600,
    actual_duration_s: null,
    dispatch_round: 3,
    is_scheduled: false,
    scheduled_at: null,
    created_at: '2026-12-08T15:00:00Z',
    canceled_at: '2026-12-08T15:10:00Z',
    canceled_by: null,
    canceled_by_role: 'system',
    cancellation_reason: reason,
    cancellation_reason_code: null,
    ...extra,
  };
}

const SERVER_TEXT = () => tr('cancel_reason.searching_abandoned');
const SCHEDULED_TEXT = () => tr('cancel_reason.searching_abandoned_scheduled');

let backend: FakeSupabase;

function serveRide(reason: string | null, extra: Record<string, unknown> = {}): void {
  const row = canceledRide(reason, extra);
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [row]));
  backend.onPath('/rest/v1/panel_rides', (req) => restRowsResponse(req, [row]));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999', phone: '+5350000009' });
});

describe('panel ride detail (admin: full page)', () => {
  beforeEach(() => {
    panel.role = 'super_admin';
  });

  it('says why the server canceled the search, not the internal code', async () => {
    serveRide('searching_abandoned');
    await renderScreen(withToasts(RideDetailPage));
    await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));

    expect(screenText()).not.toContain('searching_abandoned');
    expect(screenText()).toContain(SERVER_TEXT());
  });

  it('on a scheduled ride, says no driver took it in time', async () => {
    serveRide('searching_abandoned', { is_scheduled: true, scheduled_at: '2026-12-08T15:00:00Z' });
    await renderScreen(withToasts(RideDetailPage));
    await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));

    expect(screenText()).toContain(SCHEDULED_TEXT());
  });

  it('keeps what an admin typed', async () => {
    serveRide('El pasajero pidió cancelar por teléfono', { canceled_by_role: 'staff' });
    await renderScreen(withToasts(RideDetailPage));
    await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));

    expect(screenText()).toContain('El pasajero pidió cancelar por teléfono');
  });
});

describe('panel ride detail (marketing: read-only)', () => {
  beforeEach(() => {
    panel.role = 'marketing';
  });

  it('says who and why in words', async () => {
    serveRide('searching_abandoned');
    await renderScreen(withToasts(RideDetailPage));
    await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));

    expect(screenText()).not.toContain('searching_abandoned');
    expect(screenText()).toContain(`Sistema · ${SERVER_TEXT()}`);
  });
});

describe('panel rides list', () => {
  beforeEach(() => {
    panel.role = 'super_admin';
  });

  it('says who and why in words', async () => {
    serveRide('searching_abandoned');
    await renderScreen(withToasts(RidesPage));
    await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));

    expect(screenText()).not.toContain('searching_abandoned');
    expect(screenText()).toContain(`Sistema · ${SERVER_TEXT()}`);
  });

  it('leaves out a code it does not know', async () => {
    serveRide('some_future_code');
    await renderScreen(withToasts(RidesPage));
    await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));

    expect(screenText()).not.toContain('some_future_code');
    expect(screenText()).toContain('Sistema');
  });
});
