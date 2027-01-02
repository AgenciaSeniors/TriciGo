// ============================================================
// Panel, one ride: the parcel of a pilot business that the driver has, with no
// problem told in the app (00873, TG-447). It is not in the list of undelivered
// parcels, so the ride page is the only place where the team can pass it to
// support. The page, its window and the service run over a fake backend.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const navigation = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router, useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(), usePathname: () => '/rides',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
const panel = vi.hoisted(() => ({ role: 'operator' as string }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));

import RideDetailPage from '@/app/rides/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const Page = () => <AdminToastProvider><RideDetailPage /></AdminToastProvider>;
const a = (key: string) => tr(`parcels.${key}`, { ns: 'admin' });
const PARCEL = '/rest/v1/rpc/get_business_parcel';
const LIST = 'a[href="/undelivered-parcels"]';

let backend: FakeSupabase;
let ride: Record<string, unknown>;
/** As get_business_parcel answers one without a row in business_parcels. */
let parcel: Record<string, unknown> | null;
let refusal: { details: string; message: string } | null;
const bodies = (fn: string) => backend.requests.filter((req) => req.path === `/rest/v1/rpc/${fn}`).map((req) => req.body);
const window_ = () => document.querySelector('[role="dialog"]');
const inWindow = (text: string) => [...window_()!.querySelectorAll('button')].find((b) => b.textContent === text)!;
const show = async () => {
  await renderScreen(Page);
  await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'), 8_000);
  await flush();
};
const passToSupport = async () => {
  await press(getButton(a('support')));
  const [tell, why] = [...window_()!.querySelectorAll('textarea')];
  await typeInto(tell!, 'Espera en la puerta');
  await typeInto(why!, 'El conductor llamó');
  await press(inWindow(a('support_confirm')));
};

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  panel.role = 'operator';
  refusal = null;
  ride = {
    id: RIDE_ID, customer_id: '11111111-1111-4111-8111-111111111111', driver_id: null, corporate_account_id: '44444444-4444-4444-8444-444444444444',
    status: 'in_progress', service_type: 'moto_standard', ride_mode: 'cargo', payment_method: 'corporate', pickup_address: 'Capitolio, Centro Habana',
    dropoff_address: 'Hotel Nacional, Vedado', estimated_fare_cup: 1_250, final_fare_cup: null, estimated_distance_m: 2_600, actual_distance_m: null,
    estimated_duration_s: 600, actual_duration_s: null, dispatch_round: 1, is_scheduled: false, scheduled_at: null, created_at: '2026-12-30T15:00:00Z',
  };
  parcel = {
    ride_id: RIDE_ID, kind: 'delivery', outbound_ride_id: null, state: 'on_board', reason: null, note: null, instructions: null,
    reported_at: null, state_since: null, wait_left_s: null, failed_contacts: 0, return: null,
  };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
  backend.onPath('/rest/v1/panel_rides', (req) => restRowsResponse(req, [ride]));
  backend.onPath(PARCEL, () => json(parcel));
  backend.onPath('/rest/v1/rpc/admin_update_business_parcel', () => {
    if (refusal) return json({ code: 'P0001', hint: null, ...refusal }, { status: 400 });
    parcel = { ...parcel, state: 'support', reason: 'staff' };
    return json(parcel);
  });
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999', phone: '+5350000009' });
});

describe('a parcel on its way with no problem told in the app', { timeout: 30_000 }, () => {
  it('can be passed to support from its ride, with what the driver has to do and why', async () => {
    await show();
    await waitFor(() => expect(screenText()).toContain(a('on_ride_text')), 8_000);
    await press(getButton(a('support')));
    // It is not the one of a shop that has half an hour.
    expect(window_()!.textContent).toContain(a('support_on_board_text'));
    await press(inWindow(tr('common.cancel', { ns: 'admin' })));
    await passToSupport();
    await waitFor(() => expect(bodies('admin_update_business_parcel')).toEqual([
      { p_ride_id: RIDE_ID, p_expected_state: 'on_board', p_state: 'support', p_instructions: 'Espera en la puerta', p_reason: 'El conductor llamó' },
    ]), 8_000);
    // From here on it is in the list.
    await waitFor(() => expect(document.querySelector(LIST)).not.toBeNull(), 8_000);
    expect(screenText()).toContain(a('state_support'));
    expect(queryAllButtons(a('support'))).toEqual([]);
  });

  it('a refusal stays in the window', async () => {
    refusal = { details: 'ride_owned_by_other', message: 'Este viaje lo atiende otra persona.' };
    await show();
    await waitFor(() => expect(queryAllButtons(a('support'))).toHaveLength(1), 8_000);
    await passToSupport();
    await waitFor(() => expect(window_()?.textContent).toContain('Este viaje lo atiende otra persona.'), 8_000);
  });

  it('one that is in the list already goes there', async () => {
    parcel = { ...parcel, state: 'waiting' };
    await show();
    await waitFor(() => expect(document.querySelector(LIST)).not.toBeNull(), 8_000);
    expect(queryAllButtons(a('support'))).toEqual([]);
  });

  it('when it cannot be read, says so and can be tried again', async () => {
    backend.onPath(PARCEL, () => json({ code: 'XX000', message: 'x' }, { status: 500 }));
    await show();
    await waitFor(() => expect(screenText()).toContain(a('on_ride_failed')), 8_000);
    backend.onPath(PARCEL, () => json(parcel));
    await press(getButton(tr('common.retry', { ns: 'admin' })));
    await waitFor(() => expect(queryAllButtons(a('support'))).toHaveLength(1), 8_000);
  });

  it('a shipment that is not of the pilot has nothing of this', async () => {
    parcel = null;
    await show();
    await waitFor(() => expect(bodies('get_business_parcel')).toHaveLength(1), 8_000);
    await flush();
    expect(screenText()).not.toContain(a('on_ride'));
  });

  it.each([{ status: 'accepted' }, { corporate_account_id: null }])('with %o nobody asks for its parcel', async (change) => {
    Object.assign(ride, change);
    await show();
    expect(bodies('get_business_parcel')).toEqual([]);
  });

  it('marketing decides nothing', async () => {
    panel.role = 'marketing';
    await show();
    expect(queryAllButtons(a('support'))).toEqual([]);
  });

  it('a page that was open before the pickup shows it when the cancel is refused', async () => {
    ride.status = 'arrived_at_pickup';
    backend.onPath('/rest/v1/rpc/admin_cancel_ride', () => json({ error: 'parcel_on_board' }));
    await show();
    expect(screenText()).not.toContain(a('on_ride'));
    ride = { ...ride, status: 'in_progress' };
    await press(getButton(tr('rides.cancel_ride', { ns: 'admin' })));
    await typeInto(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea, [role="alertdialog"] textarea, [role="dialog"] input')!, 'Lo pidió el negocio');
    await press(getButton(tr('rides.cancel_submit', { ns: 'admin' })));
    await waitFor(() => expect(screenText()).toContain(tr('rides.cancel_parcel_on_board', { ns: 'admin' })), 8_000);
    await waitFor(() => expect(queryAllButtons(a('support'))).toHaveLength(1), 8_000);
  });
});
