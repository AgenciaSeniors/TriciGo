// What a shop reads of its shipments and does with them (TG-446): the real supabase-js client over a fake fetch that
// plays the server. It keeps the shipments and pages them as get_business_shipments (00872) does; who may read what is
// proved on Postgres, in supabase/tests/00872.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient;
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { businessDeliveryService as service } from '../business-delivery.service';

interface Row { ride_id: string; requested_at: string; status: string }
let asked: { fn: string; body: Record<string, unknown> }[];
let rows: Row[];
/** The server does its part and the answer does not arrive. */
let loseAnswer: boolean;
/** From this request on, the server refuses. */
let refuseFrom: number;
let refusal: { status: number; body: unknown };

const refused = (details: string, hint: string | null = null) => ({ status: 400, body: { code: 'P0001', message: 'Una frase.', details, hint } });

const functions: Record<string, (body: Record<string, unknown>) => unknown> = {
  get_business_shipments(body) {
    const key = (r: Row) => `${r.requested_at} ${r.ride_id}`;
    return [...rows].sort((a, b) => (key(a) < key(b) ? 1 : -1))
      .filter((r) => !body.p_before || key(r) < `${body.p_before} ${body.p_before_ride}`)
      .slice(0, Math.min(Number(body.p_limit), 200));
  },
  get_business_shipment: (body) => ({ ...rows.find((r) => r.ride_id === body.p_ride_id), can_cancel: true }),
  is_business_shipment: (body) => rows.some((r) => r.ride_id === body.p_ride_id),
  hand_over_business_shipment: (body) => ({ followed_by: body.p_user_id }),
  manage_business_link: (body) => ({ result: body.p_action === 'revoke' ? 'revoked' : 'renewed', share_token: body.p_action === 'revoke' ? null : 'abc' }),
  cancel_business_shipment(body) {
    const row = rows.find((r) => r.ride_id === body.p_ride_id)!;
    const changed = row.status !== 'canceled';
    row.status = 'canceled';
    return { status: 'canceled', changed };
  },
};

beforeEach(() => {
  asked = [];
  rows = [{ ride_id: 'ride-1', requested_at: '2026-12-30T14:00:00Z', status: 'searching' }];
  loseAnswer = false;
  refuseFrom = Infinity;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  client = createClient('https://x.invalid', 'key', {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const fn = new URL(String(input)).pathname.replace('/rest/v1/rpc/', '');
        const body = JSON.parse(String(init?.body));
        asked.push({ fn, body });
        if (asked.length >= refuseFrom) return json(refusal.body, refusal.status);
        const answer = functions[fn]!(body);
        if (loseAnswer) throw new TypeError('Network request failed');
        return json(answer);
      },
    },
  });
});

/** Five hundred and one, three of them at each instant. */
const many = () => Array.from({ length: 501 }, (_, n): Row => ({
  ride_id: `ride-${String(n).padStart(3, '0')}`, requested_at: new Date(Date.UTC(2026, 11, 1) + Math.floor(n / 3) * 1000).toISOString(), status: 'completed',
}));

describe('the list', () => {
  it('sends the filters, and nothing else when there are none', async () => {
    const none = { p_account_id: 'biz', p_from: null, p_to: null, p_employee_id: null, p_state: null, p_pickup_id: null, p_before: null, p_before_ride: null, p_limit: 50 };
    await service.listShipments('biz');
    await service.listShipments('biz', { from: '2026-12-01', to: '2026-12-31', employeeId: 'cora', state: 'completed', pickupId: 'place-1' }, null, 20);
    expect(asked).toEqual([
      { fn: 'get_business_shipments', body: none },
      { fn: 'get_business_shipments', body: { ...none, p_from: '2026-12-01', p_to: '2026-12-31', p_employee_id: 'cora', p_state: 'completed', p_pickup_id: 'place-1', p_limit: 20 } },
    ]);
  });

  it('a page says where the next one starts, and the last one that there is none', async () => {
    rows = many().slice(0, 5);
    const first = await service.listShipments('biz', {}, null, 2);
    expect(first.shipments.map((s) => s.ride_id)).toEqual(['ride-004', 'ride-003']);
    expect(first.next).toEqual({ requested_at: first.shipments[1]!.requested_at, ride_id: 'ride-003' });
    const second = await service.listShipments('biz', {}, first.next, 2);
    const third = await service.listShipments('biz', {}, second.next, 2);
    expect([...second.shipments, ...third.shipments].map((s) => s.ride_id)).toEqual(['ride-002', 'ride-001', 'ride-000']);
    expect(third.next).toBeNull();
  });

  it('with none there is no next page', async () => {
    rows = [];
    expect(await service.listShipments('biz')).toEqual({ shipments: [], next: null });
  });

  it('asking for more than the server gives still finds the next page', async () => {
    rows = many();
    expect((await service.listShipments('biz', {}, null, 1000)).next).not.toBeNull();
  });

  it('all of them come once each, with the filters on every page', async () => {
    rows = many();
    const all = await service.allShipments('biz', { state: 'completed' });
    expect(new Set(all.map((s) => s.ride_id)).size).toBe(501);
    expect(all).toHaveLength(501);
    expect(asked.map((r) => r.body.p_state)).toEqual(['completed', 'completed', 'completed']);
  });

  it('who stops working there halfway gets no half file', async () => {
    rows = many();
    refuseFrom = 2;
    refusal = refused('not_business_member');
    await expect(service.allShipments('biz')).rejects.toMatchObject({ code: 'NOT_BUSINESS_MEMBER', statusCode: 400 });
  });
});

describe('one shipment', () => {
  it('is read, handed over and its link managed by its id', async () => {
    expect(await service.getShipment('ride-1')).toMatchObject({ ride_id: 'ride-1', can_cancel: true });
    expect(await service.handOverShipment('ride-1', 'gil')).toEqual({ followed_by: 'gil' });
    expect(await service.manageLink('ride-1', 'revoke')).toEqual({ result: 'revoked', share_token: null });
    expect(asked).toEqual([
      { fn: 'get_business_shipment', body: { p_ride_id: 'ride-1' } },
      { fn: 'hand_over_business_shipment', body: { p_ride_id: 'ride-1', p_user_id: 'gil' } },
      { fn: 'manage_business_link', body: { p_ride_id: 'ride-1', p_action: 'revoke' } },
    ]);
  });

  it('says whether a ride is one, and never a guess when nobody answers', async () => {
    expect(await service.isShipment('ride-1')).toBe(true);
    expect(await service.isShipment('ride-of-a-person')).toBe(false);
    refuseFrom = 3;
    refusal = { status: 503, body: { message: 'down' } };
    await expect(service.isShipment('ride-1')).rejects.toBeInstanceOf(Error);
  });

  it('is canceled with the state the screen showed', async () => {
    expect(await service.cancelShipment('ride-1', 'searching', 'changed_plans')).toEqual({ status: 'canceled', changed: true });
    expect(asked).toEqual([{ fn: 'cancel_business_shipment', body: { p_ride_id: 'ride-1', p_expected_status: 'searching', p_reason: 'changed_plans' } }]);
  });

  it('the answer of a cancellation got lost: asked again, it was canceled already', async () => {
    loseAnswer = true;
    await expect(service.cancelShipment('ride-1', 'searching')).rejects.toMatchObject({ code: 'NETWORK_ERROR', statusCode: 0 });
    loseAnswer = false;
    expect(await service.cancelShipment('ride-1', 'searching')).toEqual({ status: 'canceled', changed: false });
  });

  it('a driver took it meanwhile: nothing is canceled, and the screen gets the state it is in', async () => {
    refuseFrom = 1;
    refusal = refused('business_shipment_changed', 'accepted');
    await expect(service.cancelShipment('ride-1', 'searching')).rejects.toMatchObject({
      code: 'BUSINESS_SHIPMENT_CHANGED', message: 'Una frase.', statusCode: 400, details: { about: 'accepted' },
    });
  });
});

describe.each([
  ['list', () => service.listShipments('biz'), 'BUSINESS_SHIPMENTS_FAILED'],
  ['read', () => service.getShipment('ride-1'), 'BUSINESS_SHIPMENT_FAILED'],
  ['hand over', () => service.handOverShipment('ride-1', 'gil'), 'BUSINESS_HANDOVER_FAILED'],
  ['link', () => service.manageLink('ride-1', 'send'), 'BUSINESS_LINK_FAILED'],
  ['cancel', () => service.cancelShipment('ride-1', 'searching'), 'BUSINESS_CANCEL_FAILED'],
])('when it cannot be done: %s', (_, call, failed) => {
  it.each([
    ['a refusal keeps its sentence', refused('business_shipment_not_found'), { code: 'BUSINESS_SHIPMENT_NOT_FOUND', message: 'Una frase.', statusCode: 400 }],
    ['a server without it', { status: 404, body: { code: 'PGRST202', message: 'Could not find the function', details: 'Searched for the function', hint: null } }, { code: 'BUSINESS_UNAVAILABLE', statusCode: 503 }],
    ['a failure of ours is not a refusal', { status: 500, body: { code: '57014', message: 'canceling statement due to statement timeout', details: null, hint: null } }, { code: failed, statusCode: 500 }],
  ])('%s', async (_name, answer, want) => {
    refuseFrom = 1;
    refusal = answer;
    await expect(call()).rejects.toMatchObject(want);
  });

  it('no connection is no connection', async () => {
    loseAnswer = true;
    await expect(call()).rejects.toMatchObject({ code: 'NETWORK_ERROR', statusCode: 0 });
  });
});
