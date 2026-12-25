// The invitations of a pilot business (TG-444): what goes to the server, and
// what its refusals and a server without the functions become. The real
// supabase-js client over a fake fetch.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient;
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { businessService } from '../business.service';

let asked: { method: string; path: string; args: unknown }[];
let answer: { status: number; body: unknown };

beforeEach(() => {
  asked = [];
  answer = { status: 200, body: [] };
  client = createClient('https://x.invalid', 'key', {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';
        asked.push({
          method, path: url.pathname.replace('/rest/v1/rpc/', ''),
          args: method === 'GET' ? Object.fromEntries(url.searchParams) : JSON.parse(String(init?.body)),
        });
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
