import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the Supabase client
const mockSingle = vi.fn();
const mockMaybeSingle = vi.fn();
const mockRange = vi.fn(() => ({ data: [], error: null }));
const mockOrder = vi.fn(() => ({ range: mockRange, data: [], error: null }));
const mockEq = vi.fn(() => ({ order: mockOrder, single: mockSingle, maybeSingle: mockMaybeSingle, eq: mockEq, limit: vi.fn(() => ({ data: [], error: null })) }));
const mockOr = vi.fn(() => ({ order: mockOrder }));
const mockSelect = vi.fn(() => ({ eq: mockEq, or: mockOr, single: mockSingle, order: mockOrder }));
const mockInsert = vi.fn(() => ({ select: vi.fn(() => ({ single: mockSingle })) }));
const mockRpc = vi.fn();
const mockFrom = vi.fn(() => ({ select: mockSelect, insert: mockInsert }));
const mockSupabase = { from: mockFrom, rpc: mockRpc };

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Import after mock is set up
import { walletService } from '../wallet.service';

describe('walletService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getConfigValue', () => {
    it('returns parsed string value for existing key', async () => {
      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { value: '0.15' },
              error: null,
            }),
          }),
        }),
        insert: mockInsert,
      });

      const value = await walletService.getConfigValue('commission_rate');
      expect(value).toBe('0.15');
      expect(mockFrom).toHaveBeenCalledWith('platform_config');
    });

    it('returns null for missing key', async () => {
      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: null,
              error: null,
            }),
          }),
        }),
        insert: mockInsert,
      });

      const value = await walletService.getConfigValue('nonexistent_key');
      expect(value).toBeNull();
    });

    it('handles numeric JSONB value by converting to string', async () => {
      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { value: 0.15 },
              error: null,
            }),
          }),
        }),
        insert: mockInsert,
      });

      const value = await walletService.getConfigValue('commission_rate');
      expect(value).toBe('0.15');
    });

    it('throws on Supabase error', async () => {
      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: null,
              error: { message: 'DB error', code: '42P01' },
            }),
          }),
        }),
        insert: mockInsert,
      });

      await expect(walletService.getConfigValue('commission_rate')).rejects.toEqual({
        message: 'DB error',
        code: '42P01',
      });
    });
  });

  describe('getTransactions', () => {
    // TG-97: lt_select hides a transaction someone else created (the driver approval bonus, a gift
    // received, an admin adjustment, the FX revaluation), so the list did not add up to the totals.
    // get_my_wallet_transactions (00729) returns every movement of one of the caller's wallets.
    it('reads every movement of the wallet through get_my_wallet_transactions', async () => {
      const rows = [
        {
          id: 'tx-bonus',
          type: 'promo_credit',
          reference_type: 'driver_approval_bonus',
          description: '',
          metadata: null,
          created_at: '2026-12-06T18:00:00Z',
          ledger_entries: [{ account_id: 'acc-1', amount: 5000, balance_after: 5000 }],
        },
      ];
      mockRpc.mockResolvedValueOnce({ data: rows, error: null });

      const txns = await walletService.getTransactions('acc-1', 2, 10);

      expect(mockRpc).toHaveBeenCalledWith('get_my_wallet_transactions', {
        p_account_id: 'acc-1',
        p_limit: 10,
        p_offset: 20,
      });
      expect(mockFrom).not.toHaveBeenCalledWith('ledger_transactions');
      expect(txns).toEqual(rows);
    });

    it('throws when the function refuses (not the caller\'s wallet)', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'Esa billetera no es tuya.' } });

      await expect(walletService.getTransactions('acc-2')).rejects.toMatchObject({ code: '42501' });
      expect(mockFrom).not.toHaveBeenCalledWith('ledger_transactions');
    });

    // Until 00729 is applied the function does not exist (PGRST202): read the table as before.
    it('select includes ledger_entries amount', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      const mockTxRange = vi.fn().mockResolvedValue({
        data: [
          {
            id: 'tx-1',
            description: 'Pago de viaje',
            ledger_entries: [{ account_id: 'acc-1', amount: -5000 }],
          },
        ],
        error: null,
      });
      const mockTxOrder = vi.fn().mockReturnValue({ range: mockTxRange });
      const mockTxEqInner = vi.fn().mockReturnValue({ order: mockTxOrder });
      const mockTxSelect = vi.fn().mockReturnValue({ eq: mockTxEqInner });

      mockFrom.mockReturnValueOnce({ select: mockTxSelect, insert: mockInsert });

      const txns = await walletService.getTransactions('acc-1');

      // Verify select string includes ledger_entries amount
      const selectArg = mockTxSelect.mock.calls[0]?.[0] as string;
      expect(selectArg).toContain('ledger_entries!inner');
      expect(selectArg).toContain('amount');
      expect(selectArg).toContain('account_id');

      expect(txns).toHaveLength(1);
      expect((txns[0] as any).ledger_entries[0].amount).toBe(-5000);
    });

    it('respects pagination parameters', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      const mockTxRange = vi.fn().mockResolvedValue({ data: [], error: null });
      const mockTxOrder = vi.fn().mockReturnValue({ range: mockTxRange });
      const mockTxEqInner = vi.fn().mockReturnValue({ order: mockTxOrder });
      const mockTxSelect = vi.fn().mockReturnValue({ eq: mockTxEqInner });

      mockFrom.mockReturnValueOnce({ select: mockTxSelect, insert: mockInsert });

      await walletService.getTransactions('acc-1', 2, 10);

      // page=2, pageSize=10 → from=20, to=29
      expect(mockTxRange).toHaveBeenCalledWith(20, 29);
    });
  });

  describe('getBalance', () => {
    // TG-97: the Credit tab says how much of the balance has a protected value, and the part that
    // does not (unbacked_cup, 00446) is what tells "all of it" from "part of it".
    it('returns the anchor and the unbacked part of the balance', async () => {
      const row = {
        balance: 5371, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null,
        migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: '148.0000', unbacked_cup: 3925,
      };
      const select = vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => ({ single: vi.fn().mockResolvedValue({ data: row, error: null }) })) })) }));
      mockFrom.mockReturnValueOnce({ select, insert: mockInsert } as never);

      const balance = await walletService.getBalance('u-1', 'tricicoin');

      expect(select).toHaveBeenCalledWith(expect.stringContaining('unbacked_cup'));
      expect(balance.anchorUsdCents).toBe(148);
      expect(balance.unbackedCup).toBe(3925);
    });
  });

  describe('getAccount', () => {
    it('returns account for user', async () => {
      const mockAccount = {
        id: 'wa-1',
        user_id: 'user-1',
        account_type: 'customer_cash',
        balance: 50000,
        held_balance: 0,
        currency: 'TRC',
      };

      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: mockAccount,
                error: null,
              }),
            }),
          }),
        }),
        insert: mockInsert,
      });

      const account = await walletService.getAccount('user-1');
      expect(account).toEqual(mockAccount);
      expect(mockFrom).toHaveBeenCalledWith('wallet_accounts');
    });

    it('returns null when no account exists', async () => {
      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: null,
                error: { code: 'PGRST116', message: 'No rows' },
              }),
            }),
          }),
        }),
        insert: mockInsert,
      });

      const account = await walletService.getAccount('unknown-user');
      expect(account).toBeNull();
    });
  });

  describe('getSummary', () => {
    it('returns wallet summary from RPC', async () => {
      const mockSummary = {
        available_balance: 45000,
        held_balance: 5000,
        total_earned: 100000,
        total_spent: 50000,
        currency: 'TRC',
      };

      mockRpc.mockResolvedValueOnce({ data: [mockSummary], error: null });

      const summary = await walletService.getSummary('user-1');
      expect(summary.available_balance).toBe(45000);
      expect(summary.held_balance).toBe(5000);
      expect(mockRpc).toHaveBeenCalledWith('get_wallet_summary', { p_user_id: 'user-1', p_account_type: 'customer_cash' });
    });

    it('returns defaults when RPC returns null', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: null });

      const summary = await walletService.getSummary('user-1');
      expect(summary.available_balance).toBe(0);
      expect(summary.currency).toBe('TRC');
    });
  });
});

// ── TG-122: get_my_wallet_movements (00778) ──────────────────────────────────────────────────
describe('walletService movements (TG-122)', () => {
  const W = 'ac000000-0000-4000-8000-000000000001';
  const row = (over: Record<string, unknown> = {}) => ({
    account_id: W, account_type: 'customer_cash', transaction_id: 't1', created_at: '2026-12-17T10:00:00Z',
    txn_type: 'adjustment', txn_status: 'posted', reference_category: 'admin_action', kind: 'adjustment',
    net_amount: -1, leg_amounts: [-1], ride_id: null, payment_intent_id: null, gift_note: null, gift_reversed: null,
    ...over,
  });

  beforeEach(() => { vi.clearAllMocks(); });

  it('asks the server for the filter, limit + cursor, and returns one page plus the next cursor', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [row({ transaction_id: 't3', created_at: '2026-12-17T12:00:00Z' }),
             row({ transaction_id: 't2', created_at: '2026-12-17T11:00:00Z', net_amount: '125', leg_amounts: ['125'] }),
             row({ transaction_id: 't1' })],
      error: null,
    });
    const page = await walletService.getMovements({ accountId: W, filter: 'adjustments', limit: 2,
      cursor: { at: '2026-12-18T00:00:00Z', id: 'tz' } });
    expect(mockRpc).toHaveBeenCalledWith('get_my_wallet_movements', {
      p_account_id: W, p_filter: 'adjustments', p_limit: 2, p_before_at: '2026-12-18T00:00:00Z', p_before_id: 'tz',
    });
    expect(page.items.map((m) => m.transaction_id)).toEqual(['t3', 't2']);
    expect(page.items[1]!.net_amount).toBe(125);
    expect(page.items[1]!.leg_amounts).toEqual([125]);
    expect(page.next).toEqual({ at: '2026-12-17T11:00:00Z', id: 't2' });
    expect(page.degraded).toBe(false);
  });

  it('has no next page when the server returns no extra row', async () => {
    mockRpc.mockResolvedValueOnce({ data: [row()], error: null });
    const page = await walletService.getMovements({ accountId: W, limit: 20 });
    expect(page.next).toBeNull();
    expect(page.items).toHaveLength(1);
  });

  it('rejects malformed, zero or other-wallet rows instead of guessing', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [row({ transaction_id: 'ok' }), row({ transaction_id: 'zero', net_amount: 0 }),
             row({ transaction_id: 'nan', net_amount: 'abc' }), row({ transaction_id: 'other', account_id: 'someone-else' }),
             row({ transaction_id: null })],
      error: null,
    });
    const page = await walletService.getMovements({ accountId: W });
    expect(page.items.map((m) => m.transaction_id)).toEqual(['ok']);
  });

  it('never retries a refusal against a broader reader', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'Esa billetera no es tuya.' } });
    await expect(walletService.getMovements({ accountId: W })).rejects.toMatchObject({ code: '42501' });
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('on PGRST202 reads 00729 unfiltered, with only safe fields, zero groups dropped, paged by raw length', async () => {
    mockRpc
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } })
      .mockResolvedValueOnce({
        data: [
          { id: 'g1', type: 'transfer_out', status: 'posted', reference_type: 'wallet_transfer', reference_id: null,
            description: 'Para el café', metadata: { kind: 'gift' }, created_by: null, idempotency_key: null,
            created_at: '2026-12-17T10:00:00Z', ledger_entries: [{ account_id: W, amount: 600 }] },
          { id: 'z1', type: 'adjustment', status: 'posted', reference_type: null, reference_id: null, description: '',
            metadata: null, created_by: 'me', idempotency_key: 'k', created_at: '2026-12-17T09:00:00Z',
            ledger_entries: [{ account_id: W, amount: 80 }, { account_id: W, amount: -80 }] },
          { id: 'r1', type: 'ride_payment', status: 'posted', reference_type: 'ride', reference_id: 'ride-1',
            description: 'Pago', metadata: { anchor_directives: [{ account_id: 'peer' }] }, created_by: 'me',
            idempotency_key: 'k2', created_at: '2026-12-17T08:00:00Z',
            ledger_entries: [{ account_id: W, amount: -400 }] },
        ],
        error: null,
      });
    const page = await walletService.getMovements({ accountId: W, limit: 3 });
    expect(mockRpc).toHaveBeenLastCalledWith('get_my_wallet_transactions', { p_account_id: W, p_limit: 3, p_offset: 0 });
    expect(page.degraded).toBe(true);
    expect(page.items.map((m) => [m.transaction_id, m.net_amount, m.kind])).toEqual([
      ['g1', 600, 'gift'], ['r1', -400, 'ride'],
    ]);
    expect(page.items[0]!.gift_note).toBe('Para el café');
    expect(page.items[1]!.ride_id).toBe('ride-1');
    expect(JSON.stringify(page.items)).not.toMatch(/anchor|idempotency|peer/);
    expect(page.next).toEqual({ offset: 3 });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('on PGRST202 a filtered read is unavailable, not silently unfiltered', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    await expect(walletService.getMovements({ accountId: W, filter: 'gifts' }))
      .rejects.toMatchObject({ code: 'WALLET_FILTER_UNAVAILABLE' });
  });

  it('focuses one received gift by transfer id only', async () => {
    mockRpc.mockResolvedValueOnce({ data: [row({ kind: 'gift', net_amount: 900, gift_note: 'Gracias' })], error: null });
    const m = await walletService.getGiftMovement('cf000000-0000-4000-8000-000000000003');
    expect(mockRpc).toHaveBeenCalledWith('get_my_wallet_movements', { p_gift_transfer_id: 'cf000000-0000-4000-8000-000000000003' });
    expect(m?.net_amount).toBe(900);
    mockRpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await walletService.getGiftMovement('cf000000-0000-4000-8000-000000000009')).toBeNull();
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    expect(await walletService.getGiftMovement('cf000000-0000-4000-8000-000000000009')).toBeNull();
  });

  it('lists the history accounts, null while 00778 is missing', async () => {
    mockRpc.mockResolvedValueOnce({ data: [{ account_id: W, account_type: 'driver_cash', is_active: false, is_historical: true, has_history: true }], error: null });
    expect(await walletService.getHistoryAccounts()).toEqual([
      { account_id: W, account_type: 'driver_cash', is_active: false, is_historical: true, has_history: true },
    ]);
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    expect(await walletService.getHistoryAccounts()).toBeNull();
  });

  it('reads the month value with numbers normalized, null while 00778 is missing', async () => {
    mockRpc.mockResolvedValueOnce({ data: [{ month_start: '2026-12-01T05:00:00Z', ride_count: 2, total_fare_cup: '1851' }], error: null });
    expect(await walletService.getMonthRideValue()).toEqual({ month_start: '2026-12-01T05:00:00Z', ride_count: 2, total_fare_cup: 1851 });
    mockRpc.mockResolvedValueOnce({ data: [{ month_start: '2026-12-01T05:00:00Z', ride_count: 2, total_fare_cup: null }], error: null });
    expect((await walletService.getMonthRideValue())?.total_fare_cup).toBeNull();
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    expect(await walletService.getMonthRideValue()).toBeNull();
  });
});
