// ============================================================
// Empty account — can it be deleted to free its phone number? (00706)
//
// move-driver-phone deletes the account that holds the new number before giving
// that number to the driver's old account, and in a self-service recovery it
// deletes the new account the driver signed in with. It only ever deletes an
// account with nothing in it: the same blockers as admin-delete-pending-account
// (system account, staff, money, rides), plus any movement in its wallets
// (a gift received and passed on leaves a zero balance and a history), any
// payment it started (a charged recharge stuck in processing would be credited
// to the anonymous user after the deletion), a company it created (company
// wallets are found by their creator), a block by an admin, and a driver
// application that was already submitted. The deletion itself is the same three
// steps that function runs: prepare_account_deletion, Storage cleanup, GoTrue; a
// refusal of prepare_account_deletion comes back as its blocker.
//
// Pure decision plus a thin loader and deleter over an injected client, so
// packages/api's vitest runs it (no remote imports, no Deno).
// ============================================================
import { DELETION_REFUSALS, prepareAccountDeletion, type RpcClient } from './account-deletion.ts';
import { cleanUpAccountStorage, logAccountStorageCleanup, type StorageApi } from './account-storage-cleanup.ts';
import { isPanelRole } from './panel-roles.ts';

/** Same list as admin-delete-pending-account: the platform and the anonymous user. */
export const SYSTEM_USER_IDS: ReadonlySet<string> = new Set([
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000099',
]);

export type AccountBlocker =
  | 'system_account'
  | 'is_staff'
  | 'is_blocked'
  | 'has_balance'
  | 'has_history'
  | 'has_payments'
  | 'owns_company'
  | 'has_rides'
  | 'profile_submitted'
  // prepare_account_deletion's refusals (00657), without the deletion_ prefix.
  | 'active_ride'
  | 'open_case'
  | 'debt'
  | 'payment_pending';

export interface AccountFacts {
  userId: string;
  role: string | null;
  /** users.is_active; false once an admin blocked the account (00629). */
  isActive: boolean;
  /** driver_profiles.status, or null when the account has no driver profile. */
  driverStatus: string | null;
  /** Whether any one wallet has a balance or a held amount (never summed: +100 and -100 is not empty). */
  walletNonZero: boolean;
  /** Ledger entries on any of its wallets. */
  ledgerEntries: number;
  /** payment_intents rows of the account, in any state. */
  paymentIntents: number;
  /** corporate_accounts it created. */
  companies: number;
  ridesAsCustomer: number;
  ridesAsDriver: number;
}

export function accountBlockers(f: AccountFacts): AccountBlocker[] {
  const out: AccountBlocker[] = [];
  if (SYSTEM_USER_IDS.has(f.userId)) out.push('system_account');
  if (isPanelRole(f.role)) out.push('is_staff');
  if (!f.isActive) out.push('is_blocked');
  if (f.walletNonZero) out.push('has_balance');
  if (f.ledgerEntries > 0) out.push('has_history');
  if (f.paymentIntents > 0) out.push('has_payments');
  if (f.companies > 0) out.push('owns_company');
  if (f.ridesAsCustomer > 0 || f.ridesAsDriver > 0) out.push('has_rides');
  if (f.driverStatus !== null && f.driverStatus !== 'pending_verification') out.push('profile_submitted');
  return out;
}

interface QueryError {
  message: string;
}

/** The part of supabase-js's admin client this module uses. */
export interface AdminClient extends RpcClient {
  // deno-lint-ignore no-explicit-any
  from(table: string): any;
  storage: StorageApi;
  auth: { admin: { deleteUser(id: string): PromiseLike<{ error: QueryError | null }> } };
}

export async function loadAccountFacts(
  admin: AdminClient,
  userId: string,
): Promise<AccountFacts & { driverProfileId: string | null }> {
  const { data: user, error: uErr } = await admin
    .from('users').select('id, role, is_active').eq('id', userId).maybeSingle();
  if (uErr) throw new Error(`user_lookup_failed: ${(uErr as QueryError).message}`);
  const { data: dp, error: dErr } = await admin
    .from('driver_profiles').select('id, status').eq('user_id', userId).maybeSingle();
  if (dErr) throw new Error(`driver_profile_lookup_failed: ${(dErr as QueryError).message}`);
  const { data: wallets, error: wErr } = await admin
    .from('wallet_accounts').select('id, balance, held_balance').eq('user_id', userId);
  if (wErr) throw new Error(`wallet_lookup_failed: ${(wErr as QueryError).message}`);
  const walletIds = ((wallets ?? []) as { id?: string }[]).map((w) => w.id).filter((id): id is string => !!id);
  let ledgerEntries = 0;
  if (walletIds.length > 0) {
    const { count, error: lErr } = await admin
      .from('ledger_entries').select('id', { count: 'exact', head: true }).in('account_id', walletIds);
    if (lErr) throw new Error(`ledger_lookup_failed: ${(lErr as QueryError).message}`);
    ledgerEntries = count ?? 0;
  }
  // 'canceled' (one L) is the ride_status label; a canceled ride is not history.
  const { count: asCustomer, error: cErr } = await admin
    .from('rides').select('id', { count: 'exact', head: true })
    .eq('customer_id', userId).neq('status', 'canceled');
  if (cErr) throw new Error(`customer_rides_lookup_failed: ${(cErr as QueryError).message}`);
  let asDriver = 0;
  if (dp?.id) {
    const { count, error: rErr } = await admin
      .from('rides').select('id', { count: 'exact', head: true })
      .eq('driver_id', dp.id).neq('status', 'canceled');
    if (rErr) throw new Error(`driver_rides_lookup_failed: ${(rErr as QueryError).message}`);
    asDriver = count ?? 0;
  }
  const { count: payments, error: pErr } = await admin
    .from('payment_intents').select('id', { count: 'exact', head: true }).eq('user_id', userId);
  if (pErr) throw new Error(`payment_lookup_failed: ${(pErr as QueryError).message}`);
  const { count: companies, error: coErr } = await admin
    .from('corporate_accounts').select('id', { count: 'exact', head: true }).eq('created_by', userId);
  if (coErr) throw new Error(`company_lookup_failed: ${(coErr as QueryError).message}`);
  const rows = (wallets ?? []) as { balance: number | null; held_balance: number | null }[];
  return {
    userId,
    role: (user?.role as string | undefined) ?? null,
    // A missing users row is not a blocked account; the caller decides what a missing account means.
    isActive: (user?.is_active as boolean | undefined) ?? true,
    driverStatus: (dp?.status as string | undefined) ?? null,
    driverProfileId: (dp?.id as string | undefined) ?? null,
    walletNonZero: rows.some((w) => Number(w.balance ?? 0) !== 0 || Number(w.held_balance ?? 0) !== 0),
    ledgerEntries,
    paymentIntents: payments ?? 0,
    companies: companies ?? 0,
    ridesAsCustomer: asCustomer ?? 0,
    ridesAsDriver: asDriver,
  };
}

export type DeleteEmptyOutcome =
  | { ok: true }
  | { ok: false; blockers: AccountBlocker[] }
  | { ok: false; error: string };

/** Re-checks the blockers, then deletes the way admin-delete-pending-account does. */
export async function deleteEmptyAccount(admin: AdminClient, userId: string, tag: string): Promise<DeleteEmptyOutcome> {
  const facts = await loadAccountFacts(admin, userId);
  const blockers = accountBlockers(facts);
  if (blockers.length > 0) return { ok: false, blockers };

  const prepared = await prepareAccountDeletion(admin, userId);
  if (!prepared.ok) {
    console.error(`${tag} prepare_account_deletion refused for ${userId}:`, prepared.log);
    if ((DELETION_REFUSALS as readonly string[]).includes(prepared.error)) {
      return { ok: false, blockers: [prepared.error.replace(/^deletion_/, '') as AccountBlocker] };
    }
    return { ok: false, error: prepared.error };
  }

  const cleanup = await cleanUpAccountStorage(admin.storage, { userId, driverProfileId: facts.driverProfileId });
  logAccountStorageCleanup(tag, userId, cleanup);

  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) return { ok: false, error: `auth_delete_failed: ${error.message}` };
  return { ok: true };
}
