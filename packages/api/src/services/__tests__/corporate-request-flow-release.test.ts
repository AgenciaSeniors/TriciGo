// TG-273 B2: release() keeps the owner's pointer and id while another account, or none, is signed in.
import { expect, it, vi } from 'vitest';

const ALICE = '00000000-0000-4000-8000-0000000000a1';
let user: string | null = ALICE;
const companies = new Map<string, string>(); // one company per request id

vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ auth: { getSession: async () => ({ data: { session: user ? { user: { id: user } } : null } }) } }),
}));
vi.mock('../corporate.service', () => ({
  CORPORATE_REQUEST_KEY_CONFLICT: 'X',
  corporateService: {
    findClientRequestByKey: async (id: string) =>
      companies.has(id) ? { account_id: companies.get(id), status: 'pending', name: 'E' } : null,
    submitClientRequest: async ({ request_id: id }: { request_id: string }) => {
      if (!companies.has(id)) companies.set(id, `company-${companies.size + 1}`);
      return { id: companies.get(id), status: 'pending', name: 'E' };
    },
  },
}));

import { corporateRequestFlow } from '../corporate-request-flow';
import { corporateRequestKeys, corporateRequestKeyName } from '../corporate-request-key';

it.each([['Bob', '00000000-0000-4000-8000-0000000000b2'], ['no one', null], ['Alice', ALICE]])(
  'release() with %s signed in', async (_label, other) => {
    companies.clear();
    user = ALICE;
    const items = new Map<string, string>();
    const flow = corporateRequestFlow(corporateRequestKeys({
      getItem: (k) => items.get(k) ?? null, setItem: (k, v) => { items.set(k, v); }, removeItem: (k) => { items.delete(k); },
    }));
    const sent = await flow.draft(ALICE).submit({ name: 'E' } as never);
    const draft = flow.draft(ALICE);
    expect(await draft.recover()).toMatchObject({ kind: 'found', outcome: { accountId: 'company-1' } });
    user = other;
    await draft.release('company-1');
    const stored = items.get(corporateRequestKeyName(ALICE));
    if (other === ALICE) {
      expect(stored).toBeUndefined();
      expect(draft.requestId).toBeNull();
      return;
    }
    expect(JSON.parse(stored!)).toEqual({ id: sent!.requestId, status: 'pending' });
    expect(draft.requestId).toBe(sent!.requestId);
    user = ALICE;
    expect(await flow.draft(ALICE).recover()).toMatchObject({ kind: 'found', outcome: { accountId: 'company-1' } });
    expect(await flow.draft(ALICE).submit({ name: 'E' } as never)).toMatchObject({ accountId: 'company-1' });
  });
