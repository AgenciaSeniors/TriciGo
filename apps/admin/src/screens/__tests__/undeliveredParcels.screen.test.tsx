// ============================================================
// Panel: the parcels of the businesses a driver could not deliver, and what a
// business has not paid (00873, TG-447).
//
// The page, its window and businessParcelService run for real over a fake
// backend that answers as 00873 does. What is checked: each state offers only
// its own decisions, a decision carries the state and the price the person
// saw, a return that does not fit cannot be asked for, a refusal stays in the
// window, and only who may act sees a button.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP } from '@tricigo/utils';
import type { OpenParcel } from '@tricigo/api';

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
const panel = vi.hoisted(() => ({ role: 'operator' as string }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));

import UndeliveredParcelsPage from '@/app/undelivered-parcels/page';
import { BusinessPending } from '@/components/parcels/BusinessPending';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const Page = () => <AdminToastProvider><UndeliveredParcelsPage /></AdminToastProvider>;
const Pending = () => <AdminToastProvider><BusinessPending accountId="acc-1" /></AdminToastProvider>;
const a = (key: string, options: Record<string, unknown> = {}) => tr(`parcels.${key}`, { ...options, ns: 'admin' });

const PARCEL: OpenParcel = {
  ride_id: 'ride-1', corporate_account_id: 'acc-1', business_name: 'Taller Azul', kind: 'delivery', state: 'support', state_since: '2026-12-30T15:30:00Z',
  reported_at: '2026-12-30T15:00:00Z', reason: 'nobody_there', note: 'Toqué tres veces', report_distance_m: 12, instructions: null, driver_id: 'dp-1',
  dropoff_address: 'Calle 23 #100, Vedado', return_status: null, return_failure: null,
};
const QUOTE = { fare_cup: 1_900, surge_multiplier: 1, available_cup: 1_200, covered_cup: 1_200, uncovered_cup: 700, owed_cup: 1_000, committed_cup: 0, limit_cup: 5_000, missing_cup: 0 };

let backend: FakeSupabase;
let parcels: OpenParcel[];
let quote: typeof QUOTE;
let refusal: { details: string; message: string } | 'lost' | null;
const bodies = (fn: string) => backend.requests.filter((req) => req.path === `/rest/v1/rpc/${fn}`).map((req) => req.body);
const window_ = () => document.querySelector('[role="dialog"]');
const inWindow = (text: string) => [...window_()!.querySelectorAll('button')].find((b) => b.textContent === text)!;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  panel.role = 'operator';
  parcels = [PARCEL];
  quote = QUOTE;
  refusal = null;
  backend = installFakeSupabase();
  const answer = (done: unknown) => () => {
    if (refusal === 'lost') throw new TypeError('Failed to fetch');
    return refusal ? json({ code: 'P0001', hint: null, ...refusal }, { status: 400 }) : json(done);
  };
  backend.onPath('/rest/v1/rpc/admin_open_business_parcels', () => json(parcels));
  backend.onPath('/rest/v1/rpc/get_business_return_quote', () => json(quote));
  backend.onPath('/rest/v1/rpc/authorize_business_return', answer({ return_id: 'r1', status: 'authorized', fare_cup: 1_900, covered_cup: 1_200, return_ride_id: null, repeated: false }));
  backend.onPath('/rest/v1/rpc/admin_update_business_parcel', answer({}));
  backend.onPath('/rest/v1/rpc/admin_take_business_parcel', answer({}));
  backend.onPath('/rest/v1/rpc/admin_set_business_pending_limit', answer({ limit_cup: 9_000, changed: true }));
  backend.onPath('/rest/v1/rpc/is_pilot_business', () => json(true));
  backend.onPath('/rest/v1/rpc/get_business_pending', () => json({
    owed_cup: 5_000, committed_cup: 300, limit_cup: 5_000, blocked: true,
    lines: [{ ride_id: 'ride-9', kind: 'wait', amount_cup: 5_600, paid_cup: 600, created_at: '2026-12-29T15:00:00Z' }],
  }));
});

const DECISIONS = ['return', 'support', 'hold', 'take', 'instructions'];
const offered = () => DECISIONS.filter((key) => queryAllButtons(a(key)).length > 0);
const show = async () => { await renderScreen(Page); await waitFor(() => expect(screenText()).toContain('Taller Azul')); };

describe('the queue', () => {
  it('says what happened with each parcel', async () => {
    await show();
    for (const text of [a('state_support'), a('reason_nobody_there'), 'Toqué tres veces', 'Calle 23 #100, Vedado', a('distance_m', { n: 12 })]) expect(screenText()).toContain(text);
    expect(document.querySelector('a[href="/rides/ride-1"]')).not.toBeNull();
  });

  it.each([
    [{ state: 'at_door' }, ['support']],
    [{ state: 'waiting' }, ['return', 'support']],
    [{ state: 'support' }, ['return', 'hold', 'take', 'instructions']],
    [{ state: 'held' }, ['return', 'support', 'take', 'instructions']],
    // There is no return of a return.
    [{ state: 'support', kind: 'return' }, ['hold', 'take', 'instructions']],
    [{ state: 'support', return_status: 'authorized' }, []],
  ] as [Partial<OpenParcel>, string[]][])('%o offers %o', async (change, decisions) => {
    parcels = [{ ...PARCEL, ...change }];
    await show();
    expect(offered()).toEqual(decisions);
  });

  it('marketing decides nothing', async () => {
    panel.role = 'marketing';
    await show();
    expect(offered()).toEqual([]);
  });

  it('keeps the last list when it cannot be read again, and says so', async () => {
    await show();
    backend.onPath('/rest/v1/rpc/admin_open_business_parcels', () => json({ message: 'x', code: 'XX000' }, { status: 500 }));
    await press(getButton(a('reload')));
    await waitFor(() => expect(screenText()).toContain(a('stale')));
    expect(screenText()).toContain('Taller Azul');
  });

  it('before the server has it, it does not say that there are none', async () => {
    backend.onPath('/rest/v1/rpc/admin_open_business_parcels', () => json({ code: 'PGRST202', message: 'no function' }, { status: 404 }));
    await renderScreen(Page);
    await waitFor(() => expect(screenText()).toContain(a('unavailable')));
    expect(screenText()).not.toContain(a('empty'));
  });
});

describe('a decision', () => {
  it('asks for the return at the price it showed, with the word of the shop', async () => {
    await show();
    await press(getButton(a('return')));
    await waitFor(() => expect(window_()!.textContent).toContain(formatCUP(1_900)));
    expect(window_()!.textContent).toContain(formatCUP(700));
    const confirm = () => inWindow(a('return_confirm_price', { price: formatCUP(1_900) }));
    expect(isDisabled(confirm())).toBe(true);
    await typeInto(getField(a('reason')), ' La dueña lo pidió por teléfono ');
    await press(window_()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    parcels = [];
    await press(confirm());
    await waitFor(() => expect(screenText()).toContain(a('empty')));
    expect(bodies('authorize_business_return')).toEqual([{ p_ride_id: 'ride-1', p_expected_fare_cup: 1_900, p_reason: 'La dueña lo pidió por teléfono', p_shop_agreed: true }]);
    expect(window_()).toBeNull();
  });

  it('a return that does not fit cannot be asked for', async () => {
    quote = { ...QUOTE, missing_cup: 500 };
    await show();
    await press(getButton(a('return')));
    await waitFor(() => expect(window_()!.textContent).toContain(a('quote_missing', { amount: formatCUP(500) })));
    await typeInto(getField(a('reason')), 'Lo pidió la dueña');
    expect(isDisabled(inWindow(a('return_confirm_price', { price: formatCUP(1_900) })))).toBe(true);
  });

  it('a price that changed is asked for again, and the words stay', async () => {
    await show();
    await press(getButton(a('return')));
    await waitFor(() => expect(window_()!.textContent).toContain(formatCUP(1_900)));
    await typeInto(getField(a('reason')), 'Lo pidió la dueña');
    refusal = { details: 'return_price_changed', message: 'El precio de la vuelta cambió.' };
    quote = { ...QUOTE, fare_cup: 2_300 };
    await press(inWindow(a('return_confirm_price', { price: formatCUP(1_900) })));
    await waitFor(() => expect(inWindow(a('return_confirm_price', { price: formatCUP(2_300) }))).toBeDefined());
    expect(window_()!.textContent).toContain('El precio de la vuelta cambió.');
    expect(getField(a('reason')).value).toBe('Lo pidió la dueña');
  });

  it('keeping it needs to tell the driver what to do, and goes with the state that was on the page', async () => {
    await show();
    await press(getButton(a('hold')));
    await typeInto(getField(a('reason')), 'No cabe en el límite');
    expect(isDisabled(inWindow(a('hold_confirm')))).toBe(true);
    await typeInto(getField(a('tell')), 'Llévalo a Infanta 20');
    await press(inWindow(a('hold_confirm')));
    await waitFor(() => expect(window_()).toBeNull());
    expect(bodies('admin_update_business_parcel')).toEqual([{ p_ride_id: 'ride-1', p_expected_state: 'support', p_state: 'held', p_instructions: 'Llévalo a Infanta 20', p_reason: 'No cabe en el límite' }]);
  });

  it('taking it says who has it', async () => {
    await show();
    await press(getButton(a('take')));
    await typeInto(getField(a('take_reason')), 'Yuri, en la oficina');
    await press(inWindow(a('take_confirm')));
    await waitFor(() => expect(window_()).toBeNull());
    expect(bodies('admin_take_business_parcel')).toEqual([{ p_ride_id: 'ride-1', p_expected_state: 'support', p_reason: 'Yuri, en la oficina' }]);
  });

  it('about a parcel that moved, decides nothing and reads the list', async () => {
    await show();
    await press(getButton(a('take')));
    await typeInto(getField(a('take_reason')), 'Yuri, en la oficina');
    refusal = { details: 'parcel_changed', message: 'Este envío cambió. Míralo otra vez.' };
    parcels = [{ ...PARCEL, state: 'held' }];
    await press(inWindow(a('take_confirm')));
    await waitFor(() => expect(window_()).toBeNull());
    await waitFor(() => expect(screenText()).toContain(a('state_held')));
    expect(screenText()).toContain('Este envío cambió. Míralo otra vez.');
    expect(screenText()).not.toContain(a('take_done'));
  });

  it('without an answer it does not say that it failed', async () => {
    await show();
    await press(getButton(a('instructions')));
    await typeInto(getField(a('tell')), 'Espera en la esquina');
    await typeInto(getField(a('reason')), 'La dueña va para allá');
    refusal = 'lost';
    await press(inWindow(a('instructions_confirm')));
    await waitFor(() => expect(window_()!.textContent).toContain(a('no_answer')));
    expect(getField(a('tell')).value).toBe('Espera en la esquina');
  });
});

describe('what a business has not paid', () => {
  it('shows it, and only a super admin changes the limit', async () => {
    panel.role = 'admin';
    await renderScreen(Pending);
    await waitFor(() => expect(screenText()).toContain(a('pending_blocked')));
    expect(screenText()).toContain(formatCUP(5_000));
    expect(screenText()).toContain(a('line_wait'));
    expect(queryAllButtons(a('change_limit'))).toEqual([]);
  });

  it('the new limit goes with its reason', async () => {
    panel.role = 'super_admin';
    await renderScreen(Pending);
    await waitFor(() => expect(queryAllButtons(a('change_limit'))).toHaveLength(1));
    await press(getButton(a('change_limit')));
    await typeInto(getField(a('reason')), 'Recarga mañana');
    await typeInto(getField(a('limit_cup')), '1000001');
    expect(isDisabled(inWindow(a('limit_confirm')))).toBe(true);
    await typeInto(getField(a('limit_cup')), '9000');
    await press(inWindow(a('limit_confirm')));
    await waitFor(() => expect(window_()).toBeNull());
    expect(bodies('admin_set_business_pending_limit')).toEqual([{ p_account_id: 'acc-1', p_limit_cup: 9_000, p_reason: 'Recarga mañana' }]);
  });

  it('says nothing of a company that is not in the pilot', async () => {
    backend.onPath('/rest/v1/rpc/is_pilot_business', () => json(false));
    await renderScreen(Pending);
    await waitFor(() => expect(backend.requests.some((req) => req.path.includes('is_pilot_business'))).toBe(true));
    await flush();
    expect(screenText()).not.toContain(a('pending_title'));
  });

  it('a debt that could not be read is not a zero', async () => {
    backend.onPath('/rest/v1/rpc/get_business_pending', () => json({ message: 'x', code: 'XX000' }, { status: 500 }));
    await renderScreen(Pending);
    await waitFor(() => expect(screenText()).toContain(a('pending_failed')));
    expect(screenText()).not.toContain(a('pending_none'));
  });
});
