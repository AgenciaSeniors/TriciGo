import { describe, expect, it, vi } from 'vitest';
import { accountBlockers, deleteEmptyAccount, loadAccountFacts, type AccountFacts, type AdminClient } from './empty-account';

const empty: AccountFacts = {
  userId: 'a1000000-0000-4000-8000-000000000001',
  role: 'customer',
  isActive: true,
  driverStatus: 'pending_verification',
  walletNonZero: false,
  ledgerEntries: 0,
  paymentIntents: 0,
  companies: 0,
  ridesAsCustomer: 0,
  ridesAsDriver: 0,
};

describe('accountBlockers', () => {
  it('an untouched new account has none', () => {
    expect(accountBlockers(empty)).toEqual([]);
  });

  it('no driver profile at all is fine (a Google account that never started onboarding)', () => {
    expect(accountBlockers({ ...empty, driverStatus: null })).toEqual([]);
  });

  it('rides, money, staff, a submitted application and the system accounts each block', () => {
    expect(accountBlockers({ ...empty, ridesAsDriver: 1 })).toEqual(['has_rides']);
    expect(accountBlockers({ ...empty, ridesAsCustomer: 2 })).toEqual(['has_rides']);
    expect(accountBlockers({ ...empty, walletNonZero: true })).toEqual(['has_balance']);
    expect(accountBlockers({ ...empty, ledgerEntries: 2 })).toEqual(['has_history']);
    expect(accountBlockers({ ...empty, paymentIntents: 1 })).toEqual(['has_payments']);
    expect(accountBlockers({ ...empty, companies: 1 })).toEqual(['owns_company']);
    expect(accountBlockers({ ...empty, isActive: false })).toEqual(['is_blocked']);
    expect(accountBlockers({ ...empty, role: 'operator' })).toEqual(['is_staff']);
    expect(accountBlockers({ ...empty, driverStatus: 'under_review' })).toEqual(['profile_submitted']);
    expect(accountBlockers({ ...empty, userId: '00000000-0000-0000-0000-000000000001' })).toEqual(['system_account']);
  });
});

// A fake supabase-js admin client: per-table answers, and a log of what was called.
function fakeAdmin(answers: {
  user?: { id: string; role: string; is_active?: boolean } | null;
  profile?: { id: string; status: string } | null;
  wallets?: { id?: string; balance: number; held_balance: number }[];
  ledgerEntries?: number;
  paymentIntents?: number;
  companies?: number;
  ridesAsCustomer?: number;
  ridesAsDriver?: number;
  prepareError?: { message: string; code?: string; details?: string } | null;
  deleteError?: { message: string } | null;
}) {
  const log: string[] = [];
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (col: string, v: unknown) => { filters[col] = v; return q; };
    q.neq = () => q;
    q.in = () => q;
    q.maybeSingle = async () => {
      if (table === 'users') return { data: answers.user ?? null, error: null };
      if (table === 'driver_profiles') return { data: answers.profile ?? null, error: null };
      return { data: null, error: null };
    };
    q.then = (ok: (v: unknown) => unknown) => {
      if (table === 'wallet_accounts') return Promise.resolve({ data: answers.wallets ?? [], error: null }).then(ok);
      if (table === 'ledger_entries') return Promise.resolve({ count: answers.ledgerEntries ?? 0, error: null }).then(ok);
      if (table === 'payment_intents') {
        const count = filters.user_id === undefined ? 99 : answers.paymentIntents ?? 0;
        return Promise.resolve({ count, error: null }).then(ok);
      }
      if (table === 'corporate_accounts') {
        const count = filters.created_by === undefined ? 99 : answers.companies ?? 0;
        return Promise.resolve({ count, error: null }).then(ok);
      }
      if (table === 'rides') {
        const count = 'customer_id' in filters ? answers.ridesAsCustomer ?? 0 : answers.ridesAsDriver ?? 0;
        return Promise.resolve({ count, error: null }).then(ok);
      }
      return Promise.resolve({ data: null, error: null }).then(ok);
    };
    return q;
  };
  const admin = {
    from,
    rpc: vi.fn(async (fn: string) => {
      log.push(`rpc:${fn}`);
      return answers.prepareError ? { data: null, error: answers.prepareError } : { data: {}, error: null };
    }),
    storage: {
      from: () => ({
        list: async () => ({ data: [], error: null }),
        remove: async () => ({ data: [], error: null }),
      }),
    },
    auth: {
      admin: {
        deleteUser: vi.fn(async (id: string) => {
          log.push(`deleteUser:${id}`);
          return { error: answers.deleteError ?? null };
        }),
      },
    },
  };
  return { admin: admin as unknown as AdminClient, log };
}

describe('deleteEmptyAccount', () => {
  const id = 'a1000000-0000-4000-8000-000000000002';

  it('deletes an empty account: database step first, then GoTrue', async () => {
    const { admin, log } = fakeAdmin({ user: { id, role: 'customer' }, profile: { id: 'p1', status: 'pending_verification' } });
    await expect(deleteEmptyAccount(admin, id, '[test]')).resolves.toEqual({ ok: true });
    expect(log).toEqual(['rpc:prepare_account_deletion', `deleteUser:${id}`]);
  });

  it('refuses an account with a ride and touches nothing', async () => {
    const { admin, log } = fakeAdmin({ user: { id, role: 'customer' }, profile: { id: 'p1', status: 'pending_verification' }, ridesAsDriver: 1 });
    await expect(deleteEmptyAccount(admin, id, '[test]')).resolves.toEqual({ ok: false, blockers: ['has_rides'] });
    expect(log).toEqual([]);
  });

  it('refuses an account with money', async () => {
    const { admin, log } = fakeAdmin({ user: { id, role: 'customer' }, profile: null, wallets: [{ balance: 0, held_balance: 300 }] });
    await expect(deleteEmptyAccount(admin, id, '[test]')).resolves.toEqual({ ok: false, blockers: ['has_balance'] });
    expect(log).toEqual([]);
  });

  it('refuses an account whose wallet moved money, even with a zero balance', async () => {
    const { admin, log } = fakeAdmin({
      user: { id, role: 'customer' },
      profile: null,
      wallets: [{ id: 'w1', balance: 0, held_balance: 0 }],
      ledgerEntries: 2,
    });
    await expect(deleteEmptyAccount(admin, id, '[test]')).resolves.toEqual({ ok: false, blockers: ['has_history'] });
    expect(log).toEqual([]);
  });

  it('stops when the database refuses the deletion, and says why', async () => {
    const { admin, log } = fakeAdmin({
      user: { id, role: 'customer' },
      profile: null,
      prepareError: { message: 'open case', code: 'P0001', details: 'deletion_open_case' },
    });
    await expect(deleteEmptyAccount(admin, id, '[test]')).resolves.toEqual({ ok: false, blockers: ['open_case'] });
    expect(log).toEqual(['rpc:prepare_account_deletion']);
  });

  it('an internal failure of the database step stays an error, not a blocker', async () => {
    const { admin } = fakeAdmin({
      user: { id, role: 'customer' },
      profile: null,
      prepareError: { message: 'boom', code: 'XX000' },
    });
    const out = await deleteEmptyAccount(admin, id, '[test]');
    expect(out.ok).toBe(false);
    expect('blockers' in out).toBe(false);
  });

  it('refuses an account with a payment it started, or a company it created', async () => {
    const a = fakeAdmin({ user: { id, role: 'customer' }, profile: null, paymentIntents: 1 });
    await expect(deleteEmptyAccount(a.admin, id, '[test]')).resolves.toEqual({ ok: false, blockers: ['has_payments'] });
    const b = fakeAdmin({ user: { id, role: 'customer' }, profile: null, companies: 1 });
    await expect(deleteEmptyAccount(b.admin, id, '[test]')).resolves.toEqual({ ok: false, blockers: ['owns_company'] });
    expect([...a.log, ...b.log]).toEqual([]);
  });

  it('refuses an account an admin blocked', async () => {
    const { admin, log } = fakeAdmin({ user: { id, role: 'customer', is_active: false }, profile: null });
    await expect(deleteEmptyAccount(admin, id, '[test]')).resolves.toEqual({ ok: false, blockers: ['is_blocked'] });
    expect(log).toEqual([]);
  });
});

describe('loadAccountFacts', () => {
  const id = 'a1000000-0000-4000-8000-000000000003';

  it('two wallets that cancel out are not empty', async () => {
    const { admin } = fakeAdmin({
      user: { id, role: 'customer' },
      profile: null,
      wallets: [{ id: 'w1', balance: 100, held_balance: 0 }, { id: 'w2', balance: -100, held_balance: 0 }],
    });
    const facts = await loadAccountFacts(admin, id);
    expect(facts.walletNonZero).toBe(true);
    expect(accountBlockers(facts)).toEqual(['has_balance']);
  });

  it("counts only this account's payments and companies", async () => {
    const { admin } = fakeAdmin({ user: { id, role: 'customer' }, profile: null });
    const facts = await loadAccountFacts(admin, id);
    expect(facts.paymentIntents).toBe(0);
    expect(facts.companies).toBe(0);
  });
});
