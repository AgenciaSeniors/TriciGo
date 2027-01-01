// The people and the places of a pilot business (TG-444): what goes to the server, and
// what its refusals and a server without the functions become. The real
// supabase-js client over a fake fetch.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient;
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { businessService } from '../business.service';

let asked: { method: string; path: string; args: unknown; rows?: unknown }[];
let answer: { status: number; body: unknown };
/** What each request gets, for a read of several pages. */
let answerOf: ((url: URL) => unknown) | null;

beforeEach(() => {
  asked = [];
  answer = { status: 200, body: [] };
  answerOf = null;
  client = createClient('https://x.invalid', 'key', {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';
        asked.push({
          method, path: url.pathname.replace('/rest/v1/rpc/', '').replace('/rest/v1/', ''),
          args: method === 'GET' ? Object.fromEntries(url.searchParams) : JSON.parse(String(init?.body)),
          ...(method === 'PATCH' && { rows: Object.fromEntries(url.searchParams) }),
        });
        if (answerOf) return new Response(JSON.stringify(answerOf(url)), { headers: { 'Content-Type': 'application/json' } });
        return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status, headers: { 'Content-Type': 'application/json' } });
      },
    },
  });
});

const missing = { status: 404, body: { code: 'PGRST202', message: 'Could not find the function' } };

describe('businessService', () => {
  it('asks with the arguments the server takes, and reads without writing', async () => {
    answer.body = true;
    await expect(businessService.isPilot('a-1')).resolves.toBe(true);
    await businessService.getInvitations('a-1');
    await businessService.getMyInvitations();
    await businessService.invite('a-1', '51234567', 'admin');
    await businessService.answerInvitation('i-1', false);
    answer = { status: 204, body: undefined };
    await businessService.revokeInvitation('i-1');
    expect(asked).toEqual([
      { method: 'GET', path: 'is_pilot_business', args: { p_account_id: 'a-1' } },
      { method: 'GET', path: 'get_business_invitations', args: { p_account_id: 'a-1' } },
      { method: 'GET', path: 'get_my_business_invitations', args: {} },
      { method: 'POST', path: 'create_business_invitation', args: { p_account_id: 'a-1', p_phone: '51234567', p_role: 'admin' } },
      { method: 'POST', path: 'answer_business_invitation', args: { p_invitation_id: 'i-1', p_accept: false } },
      { method: 'POST', path: 'revoke_business_invitation', args: { p_invitation_id: 'i-1' } },
    ]);
  });

  it('with a server that does not have them yet, nobody is in the pilot and nobody was invited', async () => {
    answer = missing;
    await expect(businessService.isPilot('a-1')).resolves.toBe(false);
    await expect(businessService.getMyInvitations()).resolves.toEqual([]);
    // What cannot be done says so: it never looks like it was.
    await expect(businessService.invite('a-1', '51234567', 'employee')).rejects.toMatchObject({ code: 'PGRST202' });
    await expect(businessService.answerInvitation('i-1', true)).rejects.toMatchObject({ code: 'PGRST202' });
  });

  it('gives the code and the sentence of a refusal', async () => {
    answer = { status: 400, body: { code: 'P0001', message: 'Esta invitación ya venció. Pide que te manden otra.', details: 'corporate_invitation_expired', hint: null } };
    await expect(businessService.answerInvitation('i-1', true)).rejects.toMatchObject({ code: 'CORPORATE_INVITATION_EXPIRED', message: 'Esta invitación ya venció. Pide que te manden otra.' });
  });

  it('a read that failed is not an empty list', async () => {
    answer = { status: 500, body: { code: 'XX000', message: 'failed' } };
    await expect(businessService.getMyInvitations()).rejects.toMatchObject({ code: 'XX000' });
    await expect(businessService.isPilot('a-1')).rejects.toMatchObject({ code: 'XX000' });
  });
});

describe('the places of a business', () => {
  const place = { name: 'Sucursal', address: 'Calle 23', lat: 23.1, lng: -82.4, instructions: null };
  const row = { id: 'p-1', ...place };

  it('asks for the ones in use, and says when the server has none of it', async () => {
    answer.body = [row];
    await expect(businessService.getPickups('a-1')).resolves.toEqual([row]);
    expect(asked[0]).toMatchObject({ method: 'GET', path: 'business_pickups', args: { corporate_account_id: 'eq.a-1', is_active: 'eq.true' } });
    answer = { status: 404, body: { code: 'PGRST205', message: 'Could not find the table' } };
    await expect(businessService.getPickups('a-1')).resolves.toBeNull();
    answer = { status: 500, body: { code: '57014', message: 'timeout' } };
    await expect(businessService.getPickups('a-1')).rejects.toMatchObject({ code: '57014' });
  });

  it('adds, changes and takes out of use the row it was asked, and never deletes one', async () => {
    answer.body = [row];
    await expect(businessService.savePickup('a-1', null, place)).resolves.toEqual(row);
    await businessService.savePickup('a-1', 'p-1', place);
    await businessService.removePickup('p-1');
    expect(asked.map(({ method, args, rows }) => ({ method, args, id: (rows as { id?: string })?.id }))).toEqual([
      { method: 'POST', args: { ...place, corporate_account_id: 'a-1' }, id: undefined },
      { method: 'PATCH', args: place, id: 'eq.p-1' },
      { method: 'PATCH', args: { is_active: false }, id: 'eq.p-1' },
    ]);
  });

  it.each([
    ['a name that is taken', { status: 409, body: { code: '23505', message: 'duplicate key' } }, 'CORPORATE_PICKUP_NAME'],
    ['somebody who does not manage it', { status: 403, body: { code: '42501', message: 'row-level security' } }, 'CORPORATE_NOT_ADMIN'],
    ['no row', { status: 200, body: [] }, 'CORPORATE_NOT_ADMIN'],
    ['the limit', { status: 400, body: { code: 'P0001', message: 'Frase', details: 'corporate_pickup_limit' } }, 'CORPORATE_PICKUP_LIMIT'],
    ['anything else', { status: 500, body: { code: '57014', message: 'timeout' } }, '57014'],
  ])('says it of %s, to add, change and remove', async (_case, refused, code) => {
    answer = refused;
    await expect(businessService.savePickup('a-1', null, place)).rejects.toMatchObject({ code });
    await expect(businessService.savePickup('a-1', 'p-1', place)).rejects.toMatchObject({ code });
    await expect(businessService.removePickup('p-1')).rejects.toMatchObject({ code });
  });
});

describe('who may ask for shipments', () => {
  it('reads every page: the server gives 1,000 at most', async () => {
    const all = Array.from({ length: 2_001 }, (_, n) => ({ user_id: `u-${n}` }));
    answerOf = (url) => { const from = Number(url.searchParams.get('offset') ?? 0); return all.slice(from, from + Number(url.searchParams.get('limit'))); };
    await expect(businessService.getBookers('a-1')).resolves.toHaveLength(2_001);
    expect(asked).toHaveLength(3);
    expect(asked[0]!.args).toMatchObject({ corporate_account_id: 'eq.a-1', can_book: 'eq.true', order: 'user_id.asc' });
  });

  it('null without the column; a failure is a failure', async () => {
    answer = { status: 400, body: { code: '42703', message: 'column does not exist' } };
    await expect(businessService.getBookers('a-1')).resolves.toBeNull();
    answer = { status: 500, body: { code: '57014', message: 'timeout' } };
    await expect(businessService.getBookers('a-1')).rejects.toMatchObject({ code: '57014' });
  });

  it('everybody of it, who left too, and who can be named to follow a shipment', async () => {
    const row = (user_id: string, full_name: string, role: string, is_active = true) => ({ id: `e-${user_id}`, user_id, full_name, phone: null, role, is_active, created_at: '2026-12-01T00:00:00Z' });
    answerOf = (url) => (url.pathname.includes('get_corporate_employees')
      ? [row('u-2', 'Rigo', 'employee'), row('u-3', 'Sara', 'employee'), row('u-4', 'Tomás', 'admin', false), row('u-1', 'Ana', 'admin'), row('00000000-0000-0000-0000-000000000099', '', 'admin')]
      // The permission of who left stays on.
      : [{ user_id: 'u-2' }, { user_id: 'u-4' }]);
    await expect(businessService.getPeople('a-1')).resolves.toEqual([
      { id: 'u-1', name: 'Ana', works: true, canFollow: true }, { id: 'u-2', name: 'Rigo', works: true, canFollow: true },
      { id: 'u-3', name: 'Sara', works: true, canFollow: false }, { id: 'u-4', name: 'Tomás', works: false, canFollow: false },
    ]);
  });

  it('is saved only when the server says the same', async () => {
    answer.body = [{ can_book: true }];
    await expect(businessService.setCanBook('a-1', 'u-1', true)).resolves.toBeUndefined();
    expect(asked[0]).toMatchObject({ method: 'PATCH', args: { can_book: true }, rows: { corporate_account_id: 'eq.a-1', user_id: 'eq.u-1', is_active: 'eq.true' } });
    // A trigger undid it, or no row was theirs to change.
    answer.body = [{ can_book: false }];
    await expect(businessService.setCanBook('a-1', 'u-1', true)).rejects.toMatchObject({ code: 'CORPORATE_PERMISSION_NOT_SAVED' });
    answer.body = [];
    await expect(businessService.setCanBook('a-1', 'u-1', false)).rejects.toMatchObject({ code: 'CORPORATE_PERMISSION_NOT_SAVED' });
  });

  it('the businesses of a person: none before the server has them', async () => {
    answer = missing;
    await expect(businessService.getMine()).resolves.toEqual([]);
    answer = { status: 500, body: { code: 'XX000', message: 'failed' } };
    await expect(businessService.getMine()).rejects.toMatchObject({ code: 'XX000' });
  });
});
