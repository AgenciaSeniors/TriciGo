// TG-273 B2: release() keeps the owner's pointer and id while another account,
// or none, is signed in.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ALICE = '00000000-0000-4000-8000-0000000000a1';
const BOB = '00000000-0000-4000-8000-0000000000b2';

let sessionUser: string | null = ALICE;
const accountsByRequest = new Map<string, string>();

vi.mock('../../client', () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: sessionUser ? { user: { id: sessionUser } } : null } }),
    },
  }),
}));

vi.mock('../corporate.service', () => ({
  CORPORATE_REQUEST_KEY_CONFLICT: 'CORPORATE_REQUEST_KEY_CONFLICT',
  corporateService: {
    // One company per request id, as the server's contract says.
    findClientRequestByKey: async (requestId: string) => {
      const account = accountsByRequest.get(requestId);
      return account ? { account_id: account, status: 'pending', name: 'Empresa' } : null;
    },
    submitClientRequest: async (p: { request_id: string }) => {
      if (!accountsByRequest.has(p.request_id)) accountsByRequest.set(p.request_id, `company-${accountsByRequest.size + 1}`);
      return { id: accountsByRequest.get(p.request_id), status: 'pending', name: 'Empresa' };
    },
  },
}));

import { corporateRequestFlow } from '../corporate-request-flow';
import { corporateRequestKeys, corporateRequestKeyName, type CorporateRequestKeyStore } from '../corporate-request-key';

function memory(): CorporateRequestKeyStore & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return { items, getItem: (k) => items.get(k) ?? null, setItem: (k, v) => { items.set(k, v); }, removeItem: (k) => { items.delete(k); } };
}

async function aliceWithRecoveredCompany() {
  const store = memory();
  const flow = corporateRequestFlow(corporateRequestKeys(store));
  sessionUser = ALICE;
  const sent = await flow.draft(ALICE).submit({ name: 'Empresa' } as never);
  expect(sent?.accountId).toBe('company-1');
  const draft = flow.draft(ALICE);
  const found = await draft.recover();
  expect(found).toMatchObject({ kind: 'found', outcome: { accountId: 'company-1' } });
  return { store, flow, draft, requestId: sent!.requestId };
}

beforeEach(() => {
  accountsByRequest.clear();
  sessionUser = ALICE;
});

describe('draft.release() and the signed-in account (TG-273, B2)', () => {
  for (const [label, other] of [['another account', BOB], ['no account', null]] as const) {
    it(`keeps the pointer and the id when ${label} is signed in`, async () => {
      const { store, flow, draft, requestId } = await aliceWithRecoveredCompany();
      sessionUser = other;
      await draft.release('company-1');

      expect(JSON.parse(store.items.get(corporateRequestKeyName(ALICE))!)).toEqual({ id: requestId, status: 'pending' });
      expect(draft.requestId).toBe(requestId);

      sessionUser = ALICE;
      const again = await flow.draft(ALICE).recover();
      expect(again).toMatchObject({ kind: 'found', outcome: { accountId: 'company-1', requestId } });
      const resent = await flow.draft(ALICE).submit({ name: 'Empresa' } as never);
      expect(resent).toMatchObject({ accountId: 'company-1', requestId });
    });
  }

  it('still drops the pointer when the owner is signed in', async () => {
    const { store, draft } = await aliceWithRecoveredCompany();
    await draft.release('company-1');
    expect(store.items.has(corporateRequestKeyName(ALICE))).toBe(false);
    expect(draft.requestId).toBeNull();
  });
});
