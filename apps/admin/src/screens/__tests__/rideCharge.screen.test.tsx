// ============================================================
// What the panel says was paid (TG-123). The ride detail used the estimate
// when there was no final fare, so a canceled ride with no driver read "Total
// cobrado 6,384 CUP", with a commission and a driver's share nobody got.
// Support settles charge complaints with these pages.
// ============================================================

import { tr } from '@tricigo/screen-test/i18n';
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

// The numbers of the audit: 6,384 estimated, 893 off for sharing the ride.
const RIDE = {
  id: RIDE_ID,
  customer_id: CUSTOMER_ID,
  driver_id: null,
  service_type: 'triciclo_basico',
  ride_mode: 'passenger',
  payment_method: 'cash',
  pickup_address: 'Capitolio, Centro Habana',
  dropoff_address: 'Hotel Nacional, Vedado',
  estimated_fare_cup: 6384,
  final_fare_cup: null,
  discount_amount_cup: 893,
  cancellation_fee_cup: 0,
  wait_time_charge_cup: 0,
  tip_amount: 0,
  estimated_distance_m: 2600,
  actual_distance_m: null,
  estimated_duration_s: 600,
  actual_duration_s: null,
  dispatch_round: 3,
  is_scheduled: false,
  scheduled_at: null,
  created_at: '2026-12-08T15:00:00Z',
};
const ESTIMATE = { snapshot_type: 'estimate', subtotal: 6384, total: 6384, commission_rate: 0.15, commission_amount: 958 };
// complete_ride_and_pay: 6384 - 893 + 200 of waiting = 5691; 15 % is 854.
const FINAL = { snapshot_type: 'final', subtotal: 6384, total: 5691, commission_rate: 0.15, commission_amount: 854 };
const COMPLETED = { status: 'completed', final_fare_cup: 5691, wait_time_charge_cup: 200, tip_amount: 100 };

let backend: FakeSupabase;

async function show(Page: () => ReactNode, ride: Record<string, unknown>, pricing: Record<string, unknown>): Promise<string> {
  const row = { ...RIDE, ...ride };
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [row]));
  backend.onPath('/rest/v1/panel_rides', (req) => restRowsResponse(req, [row]));
  backend.onPath('/rest/v1/ride_pricing_snapshots', (req) => restRowsResponse(req, [{ ride_id: RIDE_ID, ...pricing }]));
  await renderScreen(withToasts(Page));
  await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));
  return screenText();
}

/** Text with no spaces: a label and its amount are separate elements. */
const tight = (text: string) => text.replace(/\s+/g, '');

beforeEach(async () => {
  panel.role = 'super_admin';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999', phone: '+5350000009' });
});

describe('panel ride detail', () => {
  it('a canceled ride says nothing was charged, with no breakdown', async () => {
    const text = await show(RideDetailPage, { status: 'canceled', canceled_at: '2026-12-08T15:10:00Z' }, ESTIMATE);
    expect(text).toContain('No se cobró nada');
    for (const gone of ['Total cobrado', 'Desglose de tarifa', 'Comisión', '958', '5,426']) expect(text).not.toContain(gone);
  });

  it('a ride still searching shows an estimate, never a charge or a commission', async () => {
    const text = await show(RideDetailPage, { status: 'searching' }, ESTIMATE);
    expect(tight(text)).toContain('Estimado5,491CUP');
    for (const gone of ['cobrado', 'No se cobró', 'Comisión', '958', '5,426']) expect(text).not.toContain(gone);
  });

  it('a completed ride adds up: fare, discount, waiting and tip give the total charged', async () => {
    const text = tight(await show(RideDetailPage, COMPLETED, FINAL));
    for (const part of [
      'Tarifadelviaje6,384CUP', 'Descuento-893CUP', 'Espera200CUP', 'Propina100CUP',
      'Totalcobrado5,791CUP', 'Comisión(15%)854CUP', 'Conductor4,937CUP',
    ]) expect(text).toContain(part);
  });

  it('a completed ride without its final snapshot does not show the commission of the estimate', async () => {
    const text = await show(RideDetailPage, COMPLETED, ESTIMATE);
    expect(tight(text)).toContain('Totalcobrado5,791CUP');
    expect(text).not.toContain('958');
  });
});

describe('panel ride detail, read-only (marketing)', () => {
  beforeEach(() => {
    panel.role = 'marketing';
  });

  it('a canceled ride says nothing was charged, with no breakdown', async () => {
    const text = await show(RideDetailPage, { status: 'canceled', canceled_by_role: 'system' }, ESTIMATE);
    expect(text).toContain('No se cobró nada');
    for (const gone of ['Desglose de tarifa', 'Comisión', '958']) expect(text).not.toContain(gone);
  });

  it('a ride in progress shows the estimate without a commission', async () => {
    const text = await show(RideDetailPage, { status: 'in_progress' }, ESTIMATE);
    expect(tight(text)).toContain('Estimado5,491CUP');
    expect(text).not.toContain('Comisión');
  });

  it('a completed ride keeps its total and commission', async () => {
    const text = tight(await show(RideDetailPage, COMPLETED, FINAL));
    expect(text).toContain('Total5,691CUP');
    expect(text).toContain('Comisión854CUP');
  });

  it('without the final snapshot, the total is still what was charged', async () => {
    const text = tight(await show(RideDetailPage, COMPLETED, ESTIMATE));
    expect(text).toContain('Total5,691CUP');
    expect(text).not.toContain('Comisión');
  });
});

describe('panel rides list', () => {
  it('a canceled ride says nothing was charged', async () => {
    const text = await show(RidesPage, { status: 'canceled', canceled_by_role: 'system' }, ESTIMATE);
    expect(text).toContain('No se cobró nada');
  });

  it('a completed ride shows its final fare', async () => {
    const text = await show(RidesPage, COMPLETED, FINAL);
    expect(text).toContain('5,691 CUP');
    expect(text).not.toContain('No se cobró nada');
  });
});

describe('panel guest ride detail', { timeout: 30_000 }, () => {
  const title = tr('guest_ride.title', { ns: 'admin' });
  const setupGuest = (value: boolean) => {
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value }]));
    backend.onPath('/rest/v1/rpc/get_ride_guest_details', (req) =>
      restRowsResponse(req, [{ passenger_display_name: 'Mara P.', requester_phone: null }]),
    );
  };

  it('displays the guest separately from the requester using the detail RPC', async () => {
    setupGuest(true);
    await show(RideDetailPage, { ...COMPLETED, requester_rides_along: false }, FINAL);
    await waitFor(() => expect(screenText()).toContain('Mara P.'));
    expect(screenText()).toContain('Quien pidió el viaje');
    expect(screenText()).toContain(title);
    expect(backend.requests.find((req) => req.path.startsWith('/rest/v1/rpc/get_ride_guest_details'))?.body)
      .toMatchObject({ p_ride_id: RIDE_ID });
  });

  it('keeps the new labels and contact read hidden while disabled', async () => {
    setupGuest(false);
    expect(await show(RideDetailPage, { ...COMPLETED, requester_rides_along: false }, FINAL)).not.toContain(title);
    expect(backend.requests.some((req) => req.path.startsWith('/rest/v1/rpc/get_ride_guest_details'))).toBe(false);
  });
});
