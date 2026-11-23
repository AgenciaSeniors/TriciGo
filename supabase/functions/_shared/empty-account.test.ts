import { describe, expect, it, vi } from 'vitest';
import { accountBlockers, deleteEmptyAccount, type AccountFacts, type AdminClient } from './empty-account';

const empty: AccountFacts = {
  userId: 'a1000000-0000-4000-8000-000000000001',
  role: 'customer',
  driverStatus: 'pending_verification',
  walletBalance: 0,
  walletHeld: 0,
  ledgerEntries: 0,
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
    expect(accountBlockers({ ...empty, walletBalance: 10 })).toEqual(['has_balance']);
    expect(accountBlockers({ ...empty, walletHeld: 5 })).toEqual(['has_balance']);
    expect(accountBlockers({ ...empty, ledgerEntries: 2 })).toEqual(['has_history']);
    expect(accountBlockers({ ...empty, role: 'operator' })).toEqual(['is_staff']);
    expect(accountBlockers({ ...empty, driverStatus: 'under_review' })).toEqual(['profile_submitted']);
    expect(accountBlockers({ ...empty, userId: '00000000-0000-0000-0000-000000000001' })).toEqual(['system_account']);
  });
});

// A fake supabase-js admin client: per-table answers, and a log of what was called.
function fakeAdmin(answers: {
  user?: { id: string; role: string } | null;
  profile?: { id: string; status: string } | null;
  wallets?: { id?: string; balance: number; held_balance: number }[];
  ledgerEntries?: number;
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

  it('stops when the database refuses the deletion', async () => {
    const { admin, log } = fakeAdmin({
      user: { id, role: 'customer' },
      profile: null,
      prepareError: { message: 'open case', code: 'P0001', details: 'deletion_open_case' },
    });
    const out = await deleteEmptyAccount(admin, id, '[test]');
    expect(out.ok).toBe(false);
    expect(log).toEqual(['rpc:prepare_account_deletion']);
  });
});
