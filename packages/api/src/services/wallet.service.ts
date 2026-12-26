// ============================================================
// TriciGo — Wallet Service
// Client-side wallet operations. Financial mutations happen
// server-side via Edge Functions for safety.
// ============================================================

import type {
  WalletAccount,
  LedgerTransaction,
  WalletSummary,
  WalletAccountKind,
  DriverEarningsByZone,
  WalletRechargeRequest,
  WalletTransfer,
  DriverQuotaStatus,
  Ride,
  WalletMovement,
  WalletMovementCursor,
  WalletMovementFilter,
  WalletMovementPage,
  WalletHistoryAccount,
  WalletHistoryAccountKind,
  MonthRideValue,
} from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { validate, rechargeSchema, sendGiftSchema, giftCodeSchema, contactPhoneSchema } from '../schemas';
import { logger, classifyWalletMovement } from '@tricigo/utils';
import { AppError, NotFoundError, NetworkError, isPostgrestTransportError } from '../errors';
import { readCorporateBalance } from './_corporate-balance';
import type { WalletRide } from '@tricigo/utils/walletRideLinks';

export type WalletTransactionRide = WalletRide & Pick<Ride, 'created_at' | 'completed_at' | 'dropoff_address'>;

/** getTransactions fell back to the direct read once already (logged once per process). */
let warnedTxnsFallback = false;

/** getMovements fell back to 00729 once already (logged once per process). */
let warnedMovementsFallback = false;

const HISTORY_KINDS: readonly WalletHistoryAccountKind[] = ['customer_cash', 'tricicoin', 'driver_cash', 'driver_quota'];
/**
 * The reference categories a movement may name (00778's c_refs); anything else is 'other' and a
 * missing one is null. Both readers apply this list, so they give the same category.
 * 'wallet_account' is the FX revaluation's reference (00458).
 */
export const WALLET_REFERENCE_CATEGORIES: readonly string[] = ['ride', 'payment_intent', 'wallet_transfer', 'tip',
  'referral', 'cancellation_penalty', 'driver_approval_bonus', 'fx_revaluation', 'wallet_account', 'admin_action',
  'dispute', 'promotion'];

/** The largest page the server returns (PostgREST max_rows = 1000, supabase/config.toml). */
export const WALLET_MOVEMENTS_MAX_PAGE = 1000;

function referenceCategory(ref: string | null): string | null {
  if (ref == null) return null;
  return WALLET_REFERENCE_CATEGORIES.includes(ref) ? ref : 'other';
}

/**
 * The legs of a movement: a non-empty list of safe whole numbers (JSON numbers or numeric
 * strings) that add up exactly to the net; null otherwise.
 */
function legsMatchingNet(value: unknown, net: number): number[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const legs = value.map(wholeNumber);
  if (legs.some((l) => l == null || !Number.isSafeInteger(l))) return null;
  const sum = (legs as number[]).reduce((a, b) => a + b, 0);
  return Number.isSafeInteger(sum) && sum === net ? (legs as number[]) : null;
}

const MOVEMENT_KINDS: readonly WalletMovement['kind'][] = ['recharge', 'recharge_recovery', 'ride', 'commission', 'gift', 'gift_reversal',
  'tip', 'penalty', 'bonus', 'refund', 'adjustment', 'fx', 'transfer', 'insurance', 'other'];

/** A whole number from a JSON number or numeric string; null for anything else. */
function wholeNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) && Number.isInteger(n) ? n : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function isMissingFunction(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'PGRST202';
}

function rpcFailure(error: { code?: string; message?: string }): Error {
  if (isPostgrestTransportError(error)) return new NetworkError();
  return error as Error;
}

/**
 * One row of get_my_wallet_movements (00778) as a WalletMovement, or null when it is malformed,
 * zero, or not on the wallet asked for (never guessed into shape).
 */
function toMovement(raw: unknown, accountId: string | null): WalletMovement | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const account = text(r.account_id);
  const txn = text(r.transaction_id);
  const at = text(r.created_at);
  const net = wholeNumber(r.net_amount);
  if (!account || !txn || !at || net == null || net === 0 || !Number.isSafeInteger(net)) return null;
  if (accountId && account !== accountId) return null;
  const legs = legsMatchingNet(r.leg_amounts, net);
  if (!legs) return null;
  const type = text(r.txn_type) ?? '';
  const kindRaw = text(r.kind);
  const accountType = text(r.account_type);
  const kind = MOVEMENT_KINDS.includes(kindRaw as WalletMovement['kind']) ? (kindRaw as WalletMovement['kind']) : 'other';
  return {
    account_id: account,
    account_type: HISTORY_KINDS.includes(accountType as WalletHistoryAccountKind) ? (accountType as WalletHistoryAccountKind) : null,
    transaction_id: txn,
    created_at: at,
    txn_type: type,
    txn_status: text(r.txn_status) ?? '',
    reference_category: referenceCategory(text(r.reference_category)),
    kind,
    net_amount: net,
    leg_amounts: legs,
    ride_id: text(r.ride_id),
    payment_intent_id: kind === 'recharge' ? text(r.payment_intent_id) : null,
    gift_note: text(r.gift_note),
    description: text(r.description),
    gift_reversed: typeof r.gift_reversed === 'boolean' ? r.gift_reversed : null,
  };
}

/**
 * A row of the older get_my_wallet_transactions (00729) mapped to the same contract, for the
 * degraded read: only this wallet's entries are summed (no first-entry fallback), zero nets are
 * dropped, and nothing beyond the contract's fields is kept (no metadata, keys or descriptions
 * except a peer gift's note).
 */
function legacyToMovement(raw: unknown, accountId: string): WalletMovement | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const entries = Array.isArray(r.ledger_entries) ? (r.ledger_entries as Record<string, unknown>[]) : [];
  const mine = entries.filter((e) => e && e.account_id === accountId).map((e) => wholeNumber(e.amount));
  if (mine.length === 0 || mine.some((a) => a == null)) return null;
  const net = (mine as number[]).reduce((sum, a) => sum + a, 0);
  const txn = text(r.id);
  const at = text(r.created_at);
  if (!txn || !at || net === 0) return null;
  const type = text(r.type) ?? '';
  const ref = text(r.reference_type);
  const meta = r.metadata && typeof r.metadata === 'object' ? (r.metadata as Record<string, unknown>) : null;
  const kind = classifyWalletMovement(type, ref, typeof meta?.kind === 'string' ? meta.kind : null);
  const ownRef = text(r.created_by) ? text(r.reference_id) : null;
  // A payment intent id is the receipt link of a recharge only (a refund carries the same id).
  return {
    account_id: accountId,
    account_type: null,
    transaction_id: txn,
    created_at: at,
    txn_type: type,
    txn_status: text(r.status) ?? '',
    reference_category: referenceCategory(ref),
    kind,
    net_amount: net,
    leg_amounts: mine as number[],
    ride_id: ref === 'ride' ? ownRef : null,
    payment_intent_id: ref === 'payment_intent' && kind === 'recharge' ? ownRef : null,
    gift_note: kind === 'gift' && ref === 'wallet_transfer' ? text(r.description) : null,
    description: null,
    gift_reversed: null,
  };
}

export const walletService = {
  /**
   * Get a wallet account for the current user.
   *
   * `accountType` defaults to 'customer_cash' for backward compat
   * (the old signature was effectively `getAccount(userId)` = rider).
   * Drivers MUST pass 'tricicoin' — their earnings live on a
   * separate account and the two never mix (the legacy 'driver_cash'
   * wallet was consolidated into 'tricicoin' in mig 00300). A driver with rider
   * activity too will have BOTH rows in wallet_accounts; calling
   * without a type returns the rider one.
   */
  async getAccount(
    userId: string,
    accountType: WalletAccountKind = 'customer_cash',
  ): Promise<WalletAccount | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('wallet_accounts')
      .select('*')
      .eq('user_id', userId)
      .eq('account_type', accountType)
      .single();
    if (error && error.code !== 'PGRST116') throw error;
    return data as WalletAccount | null;
  },

  /**
   * Get wallet summary (balance, held, totals) for display.
   *
   * `accountType` selects which wallet to summarize:
   *   - 'customer_cash' (default) → rider balance
   *   - 'tricicoin' → driver earnings balance (legacy 'driver_cash' was
   *     consolidated into 'tricicoin' in mig 00300)
   *
   * Returns the owning `account_id` so callers can paginate
   * `ledger_transactions` without a second lookup.
   */
  async getSummary(
    userId: string,
    accountType: WalletAccountKind = 'customer_cash',
  ): Promise<WalletSummary> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .rpc('get_wallet_summary', {
        p_user_id: userId,
        p_account_type: accountType,
      });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return (row ?? {
      available_balance: 0,
      held_balance: 0,
      total_earned: 0,
      total_spent: 0,
      currency: 'TRC',
      account_id: null,
    }) as WalletSummary;
  },

  /**
   * Top 5 zones by driver earnings for a date range. RLS-checked via
   * the `get_driver_earnings_by_zone` RPC (see migration 00128).
   */
  async getDriverEarningsByZone(params: {
    driverId: string;
    start: Date | string;
    end: Date | string;
  }): Promise<DriverEarningsByZone[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_driver_earnings_by_zone', {
      p_driver_id: params.driverId,
      p_start: typeof params.start === 'string' ? params.start : params.start.toISOString(),
      p_end: typeof params.end === 'string' ? params.end : params.end.toISOString(),
    });
    if (error) throw error;
    return (data as DriverEarningsByZone[] | null) ?? [];
  },

  /**
   * Get transaction history for one of the caller's wallet accounts, newest first.
   *
   * Reads get_my_wallet_transactions (00729, TG-97): every transaction with an entry on that
   * wallet, with only the caller's entries. The table's read policy (lt_select) hides what someone
   * else created (the driver approval bonus, a gift received, an admin adjustment, the FX
   * revaluation), so a direct read did not add up to get_wallet_summary's totals. Until 00729 is
   * applied the function does not exist (PGRST202), and this reads the table as before.
   */
  async getTransactions(
    accountId: string,
    page = 0,
    pageSize = 20,
  ): Promise<LedgerTransaction[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data: rows, error: rpcError } = await supabase.rpc('get_my_wallet_transactions', {
      p_account_id: accountId,
      p_limit: pageSize,
      p_offset: from,
    });
    if (!rpcError) return (rows ?? []) as LedgerTransaction[];
    if ((rpcError as { code?: string }).code !== 'PGRST202') throw rpcError;
    // PGRST202 also means the arguments no longer match the function: leave a trace, once.
    if (!warnedTxnsFallback) {
      warnedTxnsFallback = true;
      logger.warn('[wallet] get_my_wallet_transactions unavailable, reading ledger_transactions directly', {
        message: (rpcError as { message?: string }).message,
      });
    }

    const { data, error } = await supabase
      .from('ledger_transactions')
      .select(`
        *,
        ledger_entries!inner(account_id, amount)
      `)
      .eq('ledger_entries.account_id', accountId)
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return data as LedgerTransaction[];
  },

  /**
   * TG-122: one page of the caller's movements on ONE of their personal wallets, newest first:
   * the signed net of each ledger transaction on that wallet, never zero, filtered on the server
   * (get_my_wallet_movements, 00778). Pass the returned `next` to read the following page; reset
   * it when the wallet, the filter or the user changes. A page has at most 1000 rows (the
   * PostgREST response cap); the server says in `has_more` whether more follow, so a full page of
   * 1000 still has a next cursor.
   *
   * Until 00778 is applied (PGRST202) an unfiltered read degrades to get_my_wallet_transactions
   * (00729) with the same safe fields and `degraded: true`; a filtered read throws
   * WALLET_FILTER_UNAVAILABLE. If 00778 disappears between pages (a cursor from it, then PGRST202)
   * this throws WALLET_HISTORY_RESTART: the caller must start the history over (cursor null), because
   * the older reader pages differently and would repeat the first rows as a continuation. Any other
   * error (a refusal, the network) is thrown as is and never retried against a broader reader.
   */
  async getMovements(params: {
    accountId: string;
    filter?: WalletMovementFilter;
    limit?: number;
    cursor?: WalletMovementCursor | null;
  }): Promise<WalletMovementPage> {
    const supabase = getSupabaseClient();
    const filter = params.filter ?? 'all';
    const limit = Math.min(Math.max(Math.trunc(params.limit ?? 20), 1), WALLET_MOVEMENTS_MAX_PAGE);
    const cursor = params.cursor ?? null;

    if (!cursor || 'at' in cursor) {
      const args: Record<string, unknown> = { p_account_id: params.accountId, p_filter: filter, p_limit: limit };
      if (cursor) {
        args.p_before_at = cursor.at;
        args.p_before_id = cursor.id;
      }
      const { data, error } = await supabase.rpc('get_my_wallet_movements', args);
      if (!error) {
        const rows = (Array.isArray(data) ? data : []).slice(0, limit) as Record<string, unknown>[];
        const items = rows.map((r) => toMovement(r, params.accountId))
          .filter((m): m is WalletMovement => m != null);
        // The server returns at most `limit` rows and says on each one whether more follow. The
        // cursor is the last row received, so a page the response cap shortened still continues.
        const lastRaw = rows.length > 0 ? rows[rows.length - 1]! : null;
        const more = rows.some((r) => r.has_more === true);
        const next = more && lastRaw && text(lastRaw.created_at) && text(lastRaw.transaction_id)
          ? { at: lastRaw.created_at as string, id: lastRaw.transaction_id as string }
          : null;
        return { items, next, degraded: false };
      }
      if (!isMissingFunction(error)) throw rpcFailure(error);
      if (cursor) {
        throw new AppError('El historial cambió. Vuelve a cargarlo desde el principio.', 'WALLET_HISTORY_RESTART', 409);
      }
      if (!warnedMovementsFallback) {
        warnedMovementsFallback = true;
        logger.warn('[wallet] get_my_wallet_movements unavailable, reading get_my_wallet_transactions');
      }
    }

    // Degraded: 00729, unfiltered, paged by raw page length. Never the direct table read.
    if (filter !== 'all') {
      throw new AppError('Los filtros del historial todavía no están disponibles.', 'WALLET_FILTER_UNAVAILABLE', 503);
    }
    const offset = cursor && 'offset' in cursor ? Math.max(Math.trunc(cursor.offset), 0) : 0;
    const { data, error } = await supabase.rpc('get_my_wallet_transactions', {
      p_account_id: params.accountId,
      p_limit: limit,
      p_offset: offset,
    });
    if (error) {
      if (isMissingFunction(error)) {
        throw new AppError('El historial no está disponible por ahora.', 'WALLET_HISTORY_UNAVAILABLE', 503);
      }
      throw rpcFailure(error);
    }
    const rows = Array.isArray(data) ? data : [];
    const items = rows.map((r) => legacyToMovement(r, params.accountId)).filter((m): m is WalletMovement => m != null);
    return { items, next: rows.length === limit ? { offset: offset + limit } : null, degraded: true };
  },

  /**
   * TG-122: the movement of one gift the caller RECEIVED, by its wallet_transfers id (from the gift
   * notification), on whichever personal wallet it landed. Null for a missing, unrelated or
   * reversal id, and while 00778 is not applied.
   */
  async getGiftMovement(transferId: string): Promise<WalletMovement | null> {
    const { data, error } = await getSupabaseClient().rpc('get_my_wallet_movements', { p_gift_transfer_id: transferId });
    if (error) {
      if (isMissingFunction(error)) return null;
      throw rpcFailure(error);
    }
    const rows = Array.isArray(data) ? data : [];
    return rows.map((r) => toMovement(r, null)).find((m): m is WalletMovement => m != null) ?? null;
  },

  /**
   * TG-122: the caller's personal wallets with a history (get_my_wallet_history_accounts, 00778).
   * Null while 00778 is not applied. Never creates a wallet.
   */
  async getHistoryAccounts(): Promise<WalletHistoryAccount[] | null> {
    const { data, error } = await getSupabaseClient().rpc('get_my_wallet_history_accounts');
    if (error) {
      if (isMissingFunction(error)) return null;
      throw rpcFailure(error);
    }
    const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
    return rows
      .filter((r) => text(r.account_id) && HISTORY_KINDS.includes(r.account_type as WalletHistoryAccountKind))
      .map((r) => ({
        account_id: r.account_id as string,
        account_type: r.account_type as WalletHistoryAccountKind,
        is_active: r.is_active === true,
        is_historical: r.is_historical === true,
        has_history: r.has_history === true,
      }));
  },

  /**
   * TG-122 (D43): the caller's completed rides as rider this America/Havana month and their stored
   * fare value (get_my_month_ride_value, 00778). Null while 00778 is not applied.
   */
  async getMonthRideValue(): Promise<MonthRideValue | null> {
    const { data, error } = await getSupabaseClient().rpc('get_my_month_ride_value');
    if (error) {
      if (isMissingFunction(error)) return null;
      throw rpcFailure(error);
    }
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
    const count = wholeNumber(row?.ride_count);
    const start = text(row?.month_start);
    if (!row || count == null || !start) return null;
    return { month_start: start, ride_count: count, total_fare_cup: wholeNumber(row.total_fare_cup) };
  },

  /** Rides the signed-in reader can open from a wallet movement. */
  async getTransactionRides(rideIds: string[]): Promise<WalletTransactionRide[]> {
    const { data, error } = await getSupabaseClient()
      .from('rides')
      .select('id, created_at, completed_at, final_fare_cup, payment_method, dropoff_address')
      .in('id', rideIds);
    if (error) throw error;
    return (data ?? []) as WalletTransactionRide[];
  },

  /**
   * Get balance (read-only, derived from ledger).
   */
  /**
   * Get available + held balance. Same backward-compat rule as
   * `getAccount`: defaults to 'customer_cash' (rider). Drivers MUST
   * pass 'tricicoin' to see their real earnings (legacy 'driver_cash'
   * was consolidated into 'tricicoin' in mig 00300).
   *
   * Wallet v2 phase 2: also returns the USD-cents equivalent + the
   * exchange-rate snapshot taken at migration (00242). Callers that
   * want to render in USD use the `*UsdCents` fields; legacy callers
   * keep using `available` / `held` (CUP-pegged) without changes.
   */
  async getBalance(
    userId: string,
    accountType: WalletAccountKind = 'customer_cash',
  ): Promise<{
    available: number;
    held: number;
    availableUsdCents: number | null;
    heldUsdCents: number | null;
    migrationRate: number | null;
    migrationBonusPct: number | null;
    anchorUsdCents: number | null;
    /** The part of the balance with no USD anchor (00446): promos, bonuses, admin credits. */
    unbackedCup: number | null;
    /** What the wallet of a driver or a company owes, in pesos (00860). The one of a rider never owes. */
    debtCup: number;
  }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('wallet_accounts')
      // Every column for a wallet that can owe: before 00860 there is no debt_cup, and asked for by its name the read fails.
      .select(accountType === 'customer_cash'
        ? 'balance, held_balance, balance_usd_cents, held_balance_usd_cents, migration_rate, migration_bonus_pct, anchor_usd_cents, unbacked_cup'
        : '*')
      .eq('user_id', userId)
      .eq('account_type', accountType)
      .single();
    if (error && error.code !== 'PGRST116') {
      // TG-91: a read that never reached the server (no internet, or our
      // 30 s timeout, which postgrest-js reports as "AbortError: ...") is a
      // lost connection. This read passes no AbortSignal of its own, so an
      // abort here is always the timeout, never a request someone cancelled.
      if (isPostgrestTransportError(error)) throw new NetworkError();
      throw error;
    }
    if (!data) {
      return { available: 0, held: 0, availableUsdCents: null, heldUsdCents: null, migrationRate: null, migrationBonusPct: null, anchorUsdCents: null, unbackedCup: null, debtCup: 0 };
    }
    const row = data as unknown as {
      balance: number;
      held_balance: number;
      balance_usd_cents: number | null;
      held_balance_usd_cents: number | null;
      migration_rate: string | number | null;
      migration_bonus_pct: string | number | null;
      // anchor_usd_cents is NUMERIC (00446 full-precision anchor) → supabase-js returns it as a
      // string; coerce to a number like migration_rate.
      anchor_usd_cents: string | number | null;
      unbacked_cup?: number | null;
      debt_cup?: number | null;
    };
    return {
      available: row.balance,
      held: row.held_balance,
      availableUsdCents: row.balance_usd_cents,
      heldUsdCents: row.held_balance_usd_cents,
      migrationRate: row.migration_rate != null ? Number(row.migration_rate) : null,
      migrationBonusPct: row.migration_bonus_pct != null ? Number(row.migration_bonus_pct) : null,
      anchorUsdCents: row.anchor_usd_cents != null ? Number(row.anchor_usd_cents) : null,
      unbackedCup: row.unbacked_cup != null ? Number(row.unbacked_cup) : null,
      debtCup: Number(row.debt_cup ?? 0),
    };
  },

  /**
   * Ensure a wallet account exists for the user. Creates one if missing.
   */
  async ensureAccount(
    userId: string,
    accountType = 'customer_cash',
  ): Promise<WalletAccount> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('ensure_wallet_account', {
      p_user_id: userId,
      p_type: accountType,
    });
    if (error) throw error;
    // RPC returns the account ID; fetch full account
    const account = await this.getAccount(userId);
    if (!account) throw new NotFoundError('WalletAccount');
    return account;
  },

  /**
   * Request a wallet recharge (customer).
   */
  async requestRecharge(
    userId: string,
    amount: number,
  ): Promise<WalletRechargeRequest> {
    const valid = validate(rechargeSchema, { userId, amount });
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('wallet_recharge_requests')
      .insert({ user_id: valid.userId, amount: valid.amount })
      .select()
      .single();
    if (error) throw error;
    logger.info('recharge_requested', { userId: valid.userId, amount: valid.amount });
    return data as WalletRechargeRequest;
  },

  /**
   * Get recharge request history for a user.
   */
  async getRechargeRequests(userId: string): Promise<WalletRechargeRequest[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('wallet_recharge_requests')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data as WalletRechargeRequest[];
  },

  // ==================== GIFTS ("Regalo") ====================
  // Closed-loop user-to-user gift of TriciCoin (00343-00345). Reframes
  // the P2P transfer removed in 00274: the recipient must be an active
  // TriciGo user and the gifted balance is spend-only (rides), never
  // withdrawable to fiat. Admin can reverse a gift + freeze wallets.

  /**
   * Send a gift to another user. Debits the sender's wallet and credits the
   * recipient's role wallet. `fromWallet` selects the source wallet by app
   * context (driver app → 'tricicoin', client/web → 'customer_cash'); when
   * omitted the server falls back to the sender's role wallet. The `send_gift`
   * RPC enforces caller identity, positive amount, active/non-frozen sender,
   * sufficient balance, and atomicity.
   * Pass `idempotencyKey` (00518) and REUSE THE SAME VALUE when retrying a
   * failed send. This call has no abort signal, so a stalled request surfaces
   * an error only after the fetch default — tens of seconds — by which time
   * the RPC may already have committed. Retrying with the same key replays
   * the original transfer instead of debiting twice; retrying without one
   * falls back to the server's 10-second (from, to, amount) heuristic, which
   * a slow timeout outruns. Generate a fresh key for a genuinely new gift,
   * so two deliberate identical sends are not collapsed into one.
   *
   * @returns the wallet_transfers id — the original one on an idempotent replay
   */
  async sendGift(
    fromUserId: string,
    toUserId: string,
    amount: number,
    note?: string,
    fromWallet?: 'customer_cash' | 'tricicoin',
    idempotencyKey?: string,
  ): Promise<string> {
    const valid = validate(sendGiftSchema, { fromUserId, toUserId, amount, note, fromWallet });
    const supabase = getSupabaseClient();

    const baseArgs = {
      p_from_user_id: valid.fromUserId,
      p_to_user_id: valid.toUserId,
      p_amount: valid.amount,
      p_note: valid.note ?? null,
      // Only sent when the caller specifies the source wallet (app context).
      // Omitted otherwise so the server uses the role-based fallback.
      ...(valid.fromWallet ? { p_from_wallet: valid.fromWallet } : {}),
    };

    let { data, error } = await supabase.rpc('send_gift', {
      ...baseArgs,
      ...(idempotencyKey ? { p_idempotency_key: idempotencyKey } : {}),
    });

    // PostgREST resolves a function by the exact set of argument NAMES, so
    // against a database without 00518 the extra key does not get ignored —
    // it makes `send_gift` unresolvable and fails the whole call (PGRST202).
    // Retrying without it keeps gifting alive while the migration is
    // pending, at the cost of falling back to the server's 10-second
    // heuristic. Deliberate: an ordering gap should degrade the protection,
    // never remove the feature. Drop this once 00518 is applied everywhere.
    if (error && idempotencyKey && /PGRST202|could not find|does not exist|schema cache/i.test(
      `${(error as { code?: string }).code ?? ''} ${error.message ?? ''}`,
    )) {
      logger.warn('send_gift_idempotency_unsupported', { hint: 'apply migration 00518' });
      ({ data, error } = await supabase.rpc('send_gift', baseArgs));
    }

    if (error) throw error;
    logger.info('gift_sent', { from: valid.fromUserId, to: valid.toUserId, amount: valid.amount });
    return data as string;
  },

  /**
   * Resolve a gift recipient by exact phone (Cuban, or E.164 from abroad). Server-side
   * rate-limited (30/h, anti-enumeration). Returns null when no active
   * user matches.
   */
  async findUserByPhone(
    phone: string,
  ): Promise<{ id: string; full_name: string; phone: string } | null> {
    const validPhone = validate(contactPhoneSchema, phone);
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('find_user_by_phone', { p_phone: validPhone });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return (row as { id: string; full_name: string; phone: string } | undefined) ?? null;
  },

  /**
   * Resolve a gift recipient by their shareable code (referral_codes,
   * reused as the gift/QR code). Server-side rate-limited (30/h).
   */
  async findUserByGiftCode(
    code: string,
  ): Promise<{ id: string; full_name: string } | null> {
    const validCode = validate(giftCodeSchema, code);
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('find_user_by_gift_code', { p_code: validCode });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return (row as { id: string; full_name: string } | undefined) ?? null;
  },

  /**
   * Get gift/transfer history for a user (sent + received). RLS on
   * wallet_transfers restricts rows to sender or recipient.
   */
  async getTransfers(userId: string): Promise<WalletTransfer[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('wallet_transfers')
      .select('*')
      .or(`from_user_id.eq.${userId},to_user_id.eq.${userId}`)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    return data as WalletTransfer[];
  },

  // ==================== CORPORATE WALLETS ====================

  /**
   * The balance of the wallet that funds a company: its creator's
   * corporate_cash, not a wallet keyed by the company id (00624).
   */
  async getCorporateBalance(
    corporateAccountId: string,
  ): Promise<{ available: number; held: number }> {
    return readCorporateBalance(corporateAccountId);
  },

  /**
   * Ensure a corporate wallet account exists.
   */
  async ensureCorporateAccount(
    corporateAccountId: string,
  ): Promise<WalletAccount> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('ensure_wallet_account', {
      p_user_id: corporateAccountId,
      p_type: 'corporate_cash',
    });
    if (error) throw error;
    // Fetch the account
    const { data: account, error: fetchError } = await supabase
      .from('wallet_accounts')
      .select('*')
      .eq('user_id', corporateAccountId)
      .eq('account_type', 'corporate_cash')
      .single();
    if (fetchError) throw fetchError;
    return account as WalletAccount;
  },

  // ==================== DRIVER QUOTA ====================

  /**
   * Get the driver's quota account.
   */
  async getDriverQuotaAccount(driverUserId: string): Promise<WalletAccount | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('wallet_accounts')
      .select('*')
      .eq('user_id', driverUserId)
      .eq('account_type', 'driver_quota')
      .single();
    if (error && error.code !== 'PGRST116') throw error;
    return data as WalletAccount | null;
  },

  /**
   * Get full quota status for a driver (balance, warnings, grace, block).
   * Calls the get_driver_quota_status RPC.
   */
  async getQuotaStatus(driverUserId: string): Promise<DriverQuotaStatus> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_driver_quota_status', {
      p_user_id: driverUserId,
    });
    if (error) throw error;
    const result = data as Record<string, unknown>;
    return {
      balance: Number(result.balance ?? 0),
      total_recharged: Number(result.total_recharged ?? 0),
      warning_active: Boolean(result.warning_active),
      grace_trips_remaining: Number(result.grace_trips_remaining ?? 0),
      blocked: Boolean(result.blocked),
      deduction_rate: Number(result.deduction_rate ?? 0.15),
    };
  },

  /**
   * Get quota balance only (lightweight read).
   */
  async getQuotaBalance(driverUserId: string): Promise<number> {
    const account = await this.getDriverQuotaAccount(driverUserId);
    return account?.balance ?? 0;
  },

  /**
   * Recharge driver quota via RPC.
   * Called after payment confirmation.
   *
   * @param driverUserId - Driver's user ID
   * @param amount - Amount in TRC whole units (= CUP)
   * @param idempotencyKey - Optional key to prevent duplicate recharges
   */
  async rechargeQuota(
    driverUserId: string,
    amount: number,
    idempotencyKey?: string,
  ): Promise<{ balance: number; recharged: number }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('recharge_driver_quota', {
      p_driver_user_id: driverUserId,
      p_amount: amount,
      p_idempotency_key: idempotencyKey ?? null,
    });
    if (error) throw error;
    const result = data as Record<string, unknown>;
    logger.info('quota_recharged', { driverUserId, amount, newBalance: result.balance as number });
    return {
      balance: Number(result.balance ?? 0),
      recharged: Number(result.recharged ?? amount),
    };
  },

  // ==================== PLATFORM CONFIG ====================

  /**
   * Get a value from the platform_config table.
   */
  async getConfigValue(key: string): Promise<string | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('platform_config')
      .select('value')
      .eq('key', key)
      .maybeSingle();
    if (error) throw error;
    return data?.value != null ? String(data.value) : null;
  },

  /**
   * Set a value in the platform_config table (admin only).
   */
  async setConfigValue(key: string, value: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('platform_config')
      .upsert({ key, value }, { onConflict: 'key' });
    if (error) throw error;
    logger.info('config_updated', { key, value });
  },

  /**
   * Wallet v2 PR 4: list the user's wallet recharge receipts so the
   * client can show a "Descargar comprobante" button next to each
   * historical recharge transaction. RLS on wallet_receipts (added
   * in migration 00235) already restricts SELECT to user_id=auth.uid().
   */
  async getReceipts(userId: string, limit = 50) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('wallet_receipts')
      .select('id, payment_intent_id, receipt_no, pdf_storage_path, pdf_generated_at, usd_charged, tc_credited, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data ?? []) as Array<{
      id: string;
      payment_intent_id: string;
      receipt_no: string;
      pdf_storage_path: string | null;
      pdf_generated_at: string | null;
      usd_charged: string;
      tc_credited: string;
      created_at: string;
    }>;
  },

  /**
   * Wallet v2 PR 4: mint a short-lived signed URL for a private
   * receipts/<user_id>/<TG-...>.pdf path. Storage RLS already
   * enforces owner-only reads — this just hands the authenticated
   * user a fresh download token.
   */
  async getReceiptSignedUrl(storagePath: string, expirySec = 3600): Promise<string> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.storage
      .from('receipts')
      .createSignedUrl(storagePath, expirySec);
    if (error) throw error;
    if (!data?.signedUrl) throw new Error('signed_url_missing');
    return data.signedUrl;
  },
};
