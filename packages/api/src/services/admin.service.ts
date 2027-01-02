
// ============================================================
// TriciGo — Admin Service
// Admin panel operations. Uses service role where needed.
// ============================================================

/**
 * supabase-js wraps a non-2xx Edge Function response in a FunctionsHttpError
 * with the raw Response on `error.context`. Pull the JSON body out so the
 * structured `{ error, blockers }` reaches the caller instead of a generic
 * "Edge Function returned a non-2xx status code".
 */
async function readFunctionErrorBody(
  error: unknown,
): Promise<{ error?: string; blockers?: string[] } | null> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (!ctx || typeof ctx.clone !== 'function') return null;
  try {
    return await ctx.clone().json();
  } catch {
    return null;
  }
}

/** Snapshot of a pending account, returned by the delete-pending-account EF. */
export interface PendingAccountSummary {
  user_id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  role: string;
  driver_status: string | null;
  wallet_balance_total: number;
  wallet_held_total: number;
  rides_as_customer: number;
  rides_as_driver: number;
  created_at: string | null;
}

/** Dry-run result: whether an account is safe to delete + why not. */
export interface PendingAccountDeletability {
  deletable: boolean;
  /** Blocker codes: system_account | self | is_staff | has_balance | has_rides */
  blockers: string[];
  summary: PendingAccountSummary;
}

import { optionalRateWithin } from './_optional-rate';
import { RIDE_COLUMNS, readRideWithGuest, type ProjectedRide } from './_ride-projection';
import type {
  AdminAction,
  AuditLog,
  DriverContract,
  DriverDocument,
  DriverProfile,
  DriverProfileWithUser,
  ExchangeRate,
  FeatureFlag,
  IncidentReport,
  LedgerTransaction,
  OnlineFleetDriver,
  PaymentIntent,
  PricingRule,
  Promotion,
  Ride,
  RidePricingSnapshot,
  RideTransition,
  ServiceTypeConfig,
  DriverScoreEvent,
  User,
  Vehicle,
  WalletRechargeRequest,
  WalletTransfer,
  Zone,
  SelfieCheck,
} from '@tricigo/types';
import type { DriverStatus } from '@tricigo/types';
import type { UserLevel } from '@tricigo/types';
import { havanaDayRangeUtc, havanaLocalToUtcIso, logger, realEmail } from '@tricigo/utils';
import { PANEL_ROLES } from '@tricigo/utils/adminPanelAccess';
import { getSupabaseClient } from '../client';
import { optionalRead } from './_optional-read';
import { parsePostgisPoint } from './_postgis-point';
import type { DeliveryDetails } from './delivery.service';

/** One line of a ride's chat as the admin panel needs it: the text, when it was
 *  said, whether it was read, and WHO said it — resolved server-side because
 *  sender_id alone means nothing to a screen that only knows names. */
export interface AdminRideMessage {
  id: string;
  body: string;
  created_at: string;
  read_at: string | null;
  senderRole: 'customer' | 'driver' | 'unknown';
}
import { exchangeRateService } from './exchange-rate.service';
import { onboardingService } from './onboarding.service';
import { buildRejectionMessage } from './_driverDocRejectionPresets';
import { exactHead, exactTotal, readPage, type PanelPageOptions } from '../pagination';
import { applyRideListFilters, escapeLikePattern, postgrestQuote, userSearchOr, type RideListFilters } from './_search';
import { rideAssistService } from './ride-assist.service';
import { AppError, NetworkError, isPostgrestTransportError, isServerUnavailable } from '../errors';
import { requireCallerId } from './_caller';
import { serverNowMs } from '../serverClock';

/** getDriverContract could not read the contract (TG-271). */
export const CONTRACT_READ_FAILED = 'CONTRACT_READ_FAILED';

/**
 * The admin RPCs raise a Spanish MESSAGE meant for the panel and put a
 * machine-readable code in DETAIL. A missing function (PGRST202) means the
 * migration is not applied yet.
 */
function adminRpcError(
  error: { code?: string; message?: string; details?: string | null },
  rpc: string,
): AppError {
  if (error.code === 'PGRST202') {
    return new AppError(
      'La base de datos todavía no tiene esta función. Avisa al equipo técnico.',
      'RPC_MISSING',
      400,
      { rpc },
    );
  }
  return new AppError(
    error.message || 'Error inesperado. Intenta de nuevo.',
    error.details || error.code || 'RPC_ERROR',
    // 400 on purpose: getErrorMessage turns 401/403 into "Sesión expirada" and
    // 5xx into a generic text, and the panel must show this message.
    400,
    { rpc, pgCode: error.code },
  );
}

interface WalletAdjustment {
  transaction_id: string;
  account_id: string;
  amount_cup: number;
  new_balance: number;
  repeated?: boolean;
}

/** A money operation of the panel whose answer never came: it may be done. */
export const MONEY_NO_ANSWER = 'MONEY_NO_ANSWER';

/**
 * Sends a money operation of the panel with the id of its attempt (00864, TG-500). The server does an id
 * once: sent again, it answers with what the first one did, and with other data it refuses and says it.
 * Before 00864 there is no such function (PGRST202): it goes to the one of until then, where a repeat
 * moves the money again.
 */
async function moveMoney<T>(
  rpc: 'admin_adjust_wallet' | 'admin_send_gift' | 'admin_refund_ride_commission',
  args: Record<string, unknown>,
  requestId: string,
): Promise<T> {
  const supabase = getSupabaseClient();
  const adminId = await requireCallerId(supabase);
  let { data, error, status } = await supabase.rpc(`${rpc}_keyed`, { p_request_id: requestId, ...args });
  const keyed = error?.code !== 'PGRST202';
  if (!keyed) ({ data, error, status } = await supabase.rpc(rpc, { ...args, p_admin_user_id: adminId }));
  // Without a code it was neither PostgREST nor Postgres who answered: the connection broke, or a gateway.
  // 400: getErrorMessage shows the message as it is.
  if (error && (!error.code || isServerUnavailable(error, status))) {
    throw new AppError(
      `No llegó la respuesta y puede que ya esté hecho. ${keyed ? 'Confirma otra vez: no se hace dos veces.' : 'Revisa el saldo antes de repetirlo.'}`,
      MONEY_NO_ANSWER,
      400,
    );
  }
  if (error) throw error;
  return data as T;
}

/**
 * USD-anchored pricing (migration 00441). When an admin edits a CUP rate, we
 * keep the USD anchor in sync (usd = cup / current_rate) so the nightly FX
 * recompute does NOT overwrite the admin's change. Maps each *_cup field
 * present in `updates` to its matching *_usd field.
 */
const CUP_TO_USD_FIELD: Record<string, string> = {
  base_fare_cup: 'base_fare_usd',
  per_km_rate_cup: 'per_km_rate_usd',
  per_minute_rate_cup: 'per_minute_rate_usd',
  min_fare_cup: 'min_fare_usd',
  per_wait_minute_rate_cup: 'per_wait_minute_rate_usd',
};

async function withUsdAnchors(updates: Record<string, unknown>): Promise<Record<string, unknown>> {
  const cupFields = Object.keys(CUP_TO_USD_FIELD).filter(
    (f) => typeof updates[f] === 'number',
  );
  if (cupFields.length === 0) return updates;
  const rate = await optionalRateWithin(() => exchangeRateService.getFreshUsdCupRate(), 5000);
  if (rate === null) throw new AppError('Exchange rate could not be confirmed', 'FX_UNAVAILABLE', 503);
  const out: Record<string, unknown> = { ...updates };
  for (const f of cupFields) {
    const usdField = CUP_TO_USD_FIELD[f];
    if (!usdField) continue;
    out[usdField] = (updates[f] as number) / rate;
  }
  return out;
}

/** driver_id → active vehicle (type + plate) for getOnlineFleet enrichment.
    Module-level so it survives the 30s poll + realtime refetch churn of the
    live map. A `null` type is a cached miss (driver without an active vehicle
    row). `at` is when it was read: an entry older than
    ONLINE_FLEET_VEHICLE_TTL_MS counts as missing, because since 00745 a driver
    can change the vehicle he works with (it used to stay until page reload). */
const onlineFleetVehicleCache = new Map<
  string,
  { type: OnlineFleetDriver['vehicle_type']; plate: string | null; at: number }
>();
const ONLINE_FLEET_VEHICLE_TTL_MS = 60_000;

/**
 * The counts of the panel home, bell and /reports (get_admin_dashboard_metrics, 00737), each with
 * the filter of the list it links to. null: not known. Before 00737 the function only had the
 * first four, and its "online", "revenue" and "to verify" counted something else: those are never
 * read, so the panel shows a dash instead of a wrong number.
 */
export interface DashboardMetrics {
  active_rides: number | null;
  searching_rides: number | null;
  /** Rides requested today (Cuba), in any state. */
  total_rides_today: number | null;
  open_incidents: number | null;
  completed_today: number | null;
  canceled_today: number | null;
  /** Online drivers with a heartbeat in the last 3 minutes. */
  online_with_signal: number | null;
  /** The platform's commission of today, as in /earnings. Always null for the operator and marketing. */
  commission_today: number | null;
  /** Drivers who sent their request (under_review). */
  drivers_to_review: number | null;
  /** Drivers who started the sign-up and never sent it (pending_verification). */
  unfinished_signups: number | null;
  pending_businesses: number | null;
  open_tickets: number | null;
  pending_poi_submissions: number | null;
  /** Disputes nobody took yet (status open), test accounts included, as /disputes lists them. */
  open_disputes: number | null;
  /** Vehicles waiting in /vehicle-review: in review, or approved with a plate to confirm (00745). */
  vehicles_to_review: number | null;
  /** Undelivered parcels of the businesses that wait for the team in /undelivered-parcels (00873). */
  parcels_to_decide: number | null;
}

/** A count from an RPC: PostgREST sends a bigint as a number; anything else is not known. */
function countOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
  if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v);
  return null;
}

/** Before 00873 there are no such parcels, which is a zero and not an unknown. */
function parcelsToDecide(answer: { data: unknown; error: { code?: string } | null } | undefined): number | null {
  if (answer?.error) return answer.error.code === 'PGRST202' ? 0 : null;
  if (!Array.isArray(answer?.data)) return null;
  return (answer.data as { state?: string; return_status?: string | null }[]).filter((one) => (one.state === 'support' || one.state === 'held') && one.return_status !== 'authorized').length;
}

export function parseDashboardMetrics(row: unknown): DashboardMetrics {
  const r = (typeof row === 'object' && row !== null ? row : {}) as Record<string, unknown>;
  const n = (key: string): number | null => {
    const v = r[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  return {
    active_rides: n('active_rides'),
    searching_rides: n('searching_rides'),
    total_rides_today: n('total_rides_today'),
    open_incidents: n('open_incidents'),
    completed_today: n('completed_today'),
    canceled_today: n('canceled_today'),
    online_with_signal: n('online_with_signal'),
    commission_today: n('commission_today'),
    drivers_to_review: n('drivers_to_review'),
    unfinished_signups: n('unfinished_signups'),
    pending_businesses: n('pending_businesses'),
    open_tickets: n('open_tickets'),
    pending_poi_submissions: n('pending_poi_submissions'),
    open_disputes: n('open_disputes'),
    vehicles_to_review: n('vehicles_to_review'),
    parcels_to_decide: n('parcels_to_decide'),
  };
}

export interface AuditFilters {
  dateFrom?: string;
  dateTo?: string;
  adminId?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
}

export type AuditPerson = Pick<User, 'id' | 'full_name' | 'role'>;

export function isAuditUuid(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
}

function auditBounds({ dateFrom, dateTo }: AuditFilters) {
  if (dateFrom && dateTo && dateFrom > dateTo) throw new RangeError('Invalid audit date range');
  const start = dateFrom && havanaLocalToUtcIso(dateFrom + 'T00:00');
  if (!dateTo) return { start };
  // Validate before calendar arithmetic, which would normalize an impossible day.
  havanaLocalToUtcIso(dateTo + 'T00:00');
  const next = new Date(dateTo + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  const end = havanaLocalToUtcIso(next.toISOString().slice(0, 10) + 'T00:00');
  return { start, end };
}

export function validAuditDates(filters: AuditFilters): boolean {
  try {
    auditBounds(filters);
    return true;
  } catch {
    return false;
  }
}

function auditQuery(filters: AuditFilters = {}, head = false) {
  const { start, end } = auditBounds(filters);
  const table = getSupabaseClient().from('admin_actions');
  let query = head ? table.select('id', exactHead)
    : table.select('*, actor:users!admin_actions_admin_id_fkey(full_name, phone, email, role)');
  if (start) query = query.gte('created_at', start);
  if (end) query = query.lt('created_at', end);
  if (filters.adminId) query = query.eq('admin_id', filters.adminId);
  if (filters.action) query = query.eq('action', filters.action);
  if (filters.targetType) query = query.eq('target_type', filters.targetType);
  const target = filters.targetId?.trim();
  if (target) query = query.eq('target_id', isAuditUuid(target) ? target.toLowerCase() : target);
  return query;
}

type AuditEvent = Pick<AdminAction, 'id' | 'action' | 'target_type' | 'target_id' | 'new_values'>
  & Partial<Pick<AdminAction, 'admin_id'>>;

export interface AuditMovementEntry {
  amount: number;
  before: number;
  after: number;
}

type AuditLink = {
  eventId: string;
  target: string;
  key: string;
  // Compared with ledger_transactions.created_by after the explicit lookup, never used to search.
  actor: string | null;
} & (
  | { kind: 'refund'; transaction: string; amount: number }
  | { kind: 'gift' }
  | { kind: 'recharge' }
);

interface AuditTransaction {
  id: string;
  status: string;
  type: string;
  idempotency_key: string;
  created_by: string | null;
  reference_type: string;
  reference_id: string;
  ledger_entries: { account_id: string; amount: number; balance_after: number }[];
}
interface AuditDispute {
  id: string;
  ride_id: string;
  ride: { customer_id: string } | null;
  refund_transaction_id: string;
  refund_amount_trc: number;
}
interface AuditTransfer {
  id: string;
  amount: number;
  from_user_id: string;
  to_user_id: string;
  from_user: { role: string } | null;
  to_user: { role: string } | null;
}
interface AuditRecharge { id: string; user_id: string; amount: number; status: string }
interface AuditAccount { id: string; user_id: string; account_type: string }

const PLATFORM_OWNER = '00000000-0000-0000-0000-000000000001';
const transactionFields = 'id,status,type,idempotency_key,created_by,reference_type,reference_id,' +
  'ledger_entries!ledger_entries_transaction_id_fkey(account_id,amount,balance_after)';

function auditLink(row: AuditEvent): AuditLink | null {
  if (!isAuditUuid(row.target_id)) return null;
  const target = row.target_id.toLowerCase();
  const eventId = row.id;
  const actor = isAuditUuid(row.admin_id) ? row.admin_id.toLowerCase() : null;
  if (row.action === 'dispute_escalation_refunded' && row.target_type === 'ride_dispute') {
    if (row.new_values?.redacted) return null;
    const transaction = row.new_values?.refund_transaction_id;
    const amount = row.new_values?.refund_amount_trc;
    if (!isAuditUuid(transaction) || typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) return null;
    return { kind: 'refund', target, eventId, actor, transaction: transaction.toLowerCase(), amount, key: 'dispute_refund:' + target };
  }
  if (row.action === 'reverse_gift' && row.target_type === 'wallet_transfer') {
    return { kind: 'gift', target, eventId, actor, key: 'gift_reversal:' + target };
  }
  if (row.action === 'approve_recharge' && row.target_type === 'wallet_recharge_request') {
    return { kind: 'recharge', target, eventId, actor, key: 'recharge:' + target };
  }
  return null;
}

// A failed chunk leaves its events unavailable without affecting another chunk.
async function auditBatch<T>(table: string, select: string, field: string, ids: string[], signal?: AbortSignal): Promise<T[]> {
  const keys = [...new Set(ids)];
  const chunks: Promise<T[]>[] = [];
  async function read(values: string[]): Promise<T[]> {
    if (signal?.aborted) return [];
    const query = getSupabaseClient().from(table).select(select).in(field, values);
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    return !signal?.aborted && !error && Array.isArray(data) ? data as unknown as T[] : [];
  }
  for (let i = 0; i < keys.length; i += 20) {
    chunks.push(read(keys.slice(i, i + 20)).catch(() => []));
  }
  return (await Promise.all(chunks)).flat();
}

function unique<T>(rows: T[], matches: (row: T) => boolean) {
  const found = rows.filter(matches);
  return found.length === 1 ? found[0] : undefined;
}

interface AuditSources {
  transactions: AuditTransaction[];
  disputes: AuditDispute[];
  gifts: AuditTransfer[];
  recharges: AuditRecharge[];
  accounts: AuditAccount[];
}

function verifiedEntries(link: AuditLink, sources: AuditSources): AuditMovementEntry[] | null {
  const { transactions, disputes, gifts, recharges, accounts } = sources;
  const tx = unique(transactions, item => link.kind === 'refund'
    ? item.id === link.transaction : item.idempotency_key === link.key);
  if (!tx || !isAuditUuid(tx.id) || tx.status !== 'posted' || tx.idempotency_key !== link.key
    || tx.type !== (link.kind === 'recharge' ? 'recharge' : 'adjustment') || !Array.isArray(tx.ledger_entries)) return null;
  // All three writers stamp created_by with the acting admin. A second event about the same object
  // (another admin, or an idempotent re-approval) keeps its row but never borrows this movement.
  if (!link.actor || !isAuditUuid(tx.created_by) || tx.created_by.toLowerCase() !== link.actor) return null;

  function account(owner: string, type: string) {
    if (!isAuditUuid(owner)) return;
    return unique(accounts, a => a.user_id === owner && a.account_type === type)?.id;
  }

  let credit: string | undefined;
  let debit: string | undefined;
  let amount: number;
  if (link.kind === 'refund') {
    // 00187 references the ride. The key and the stored refund identify the dispute.
    const d = unique(disputes, item => item.id === link.target);
    if (!d?.ride || !isAuditUuid(d.ride_id) || d.refund_transaction_id !== tx.id || d.refund_amount_trc !== link.amount
      || tx.reference_type !== 'ride' || tx.reference_id !== d.ride_id) return null;
    credit = account(d.ride.customer_id, 'customer_cash');
    debit = account(PLATFORM_OWNER, 'platform_revenue');
    amount = link.amount;
  } else if (link.kind === 'gift') {
    const gift = unique(gifts, item => item.id === link.target);
    if (!gift?.from_user?.role || !gift.to_user?.role || gift.from_user_id === gift.to_user_id
      || tx.reference_type !== 'wallet_transfer' || tx.reference_id !== gift.id) return null;
    // Match _gift_wallet_type (00343). A changed role may make an old reversal unverifiable.
    credit = account(gift.from_user_id, gift.from_user.role === 'driver' ? 'tricicoin' : 'customer_cash');
    debit = account(gift.to_user_id, gift.to_user.role === 'driver' ? 'tricicoin' : 'customer_cash');
    amount = gift.amount;
  } else {
    const request = unique(recharges, item => item.id === link.target);
    if (!request || request.status !== 'approved' || tx.reference_type !== 'recharge_request'
      || tx.reference_id !== request.id) return null;
    credit = account(request.user_id, 'customer_cash');
    amount = request.amount;
  }

  const entries = tx.ledger_entries;
  if (!Number.isSafeInteger(amount) || amount <= 0 || !isAuditUuid(credit)
    || entries.length !== (link.kind === 'recharge' ? 1 : 2)
    || !unique(entries, e => e.account_id === credit && e.amount === amount)) return null;
  if (link.kind !== 'recharge' && (!isAuditUuid(debit) || debit === credit
    || !unique(entries, e => e.account_id === debit && e.amount === -amount))) return null;
  if (entries.some(e => !Number.isSafeInteger(e.balance_after) || !Number.isSafeInteger(e.balance_after - e.amount))) return null;
  return entries.map(e => ({ amount: e.amount, before: e.balance_after - e.amount, after: e.balance_after }));
}

async function getAuditMovements(rows: AuditEvent[], signal?: AbortSignal): Promise<Map<string, AuditMovementEntry[]>> {
  const result = new Map<string, AuditMovementEntry[]>();
  const links = rows.map(auditLink).filter((link): link is AuditLink => !!link);
  if (!links.length || signal?.aborted) return result;
  const targets = (kind: AuditLink['kind']) => links.filter(link => link.kind === kind).map(link => link.target);
  const [byId, byKey, disputes, gifts, recharges] = await Promise.all([
    auditBatch<AuditTransaction>('ledger_transactions', transactionFields, 'id',
      links.flatMap(link => link.kind === 'refund' ? [link.transaction] : []), signal),
    auditBatch<AuditTransaction>('ledger_transactions', transactionFields, 'idempotency_key',
      links.filter(link => link.kind !== 'refund').map(link => link.key), signal),
    auditBatch<AuditDispute>('ride_disputes',
      'id,ride_id,refund_transaction_id,refund_amount_trc,ride:rides!ride_disputes_ride_id_fkey(customer_id)',
      'id', targets('refund'), signal),
    auditBatch<AuditTransfer>('wallet_transfers', 'id,amount,from_user_id,to_user_id,' +
      'from_user:users!wallet_transfers_from_user_id_fkey(role),to_user:users!wallet_transfers_to_user_id_fkey(role)',
      'id', targets('gift'), signal),
    auditBatch<AuditRecharge>('wallet_recharge_requests', 'id,user_id,amount,status', 'id', targets('recharge'), signal),
  ]);
  if (signal?.aborted) return result;
  const owners = [
    ...disputes.flatMap(d => [d.ride?.customer_id, PLATFORM_OWNER]),
    ...gifts.flatMap(g => [g.from_user_id, g.to_user_id]),
    ...recharges.map(r => r.user_id),
  ].filter(isAuditUuid);
  const accounts = await auditBatch<AuditAccount>('wallet_accounts', 'id,user_id,account_type', 'user_id', owners, signal);
  if (signal?.aborted) return result;
  for (const link of links) {
    const entries = verifiedEntries(link, {
      transactions: link.kind === 'refund' ? byId : byKey, disputes, gifts, recharges, accounts,
    });
    if (entries) result.set(link.eventId, entries);
  }
  return result;
}

interface UserListFilters {
  search?: string;
  /** A user role, 'all', or (panel list only) 'team' = the four panel roles. */
  role?: string;
  dateFrom?: string;
  dateTo?: string;
  isActive?: boolean;
}

/**
 * The users query. 'panel' is the paged users list: Team tab and real-email search.
 * 'legacy' is the notification picker's lookup: one role and name or phone only.
 */
function usersQuery(filters: UserListFilters, head = false, scope: 'panel' | 'legacy' = 'panel') {
  const table = getSupabaseClient().from('users');
  let query = head ? table.select('id', exactHead) : table.select('*');
  if (scope === 'panel' && filters.role === 'team') {
    query = query.in('role', [...PANEL_ROLES]);
  } else if (filters.role && filters.role !== 'all' && filters.role !== 'team') {
    query = query.eq('role', filters.role);
  }
  const search = userSearchOr(filters.search ?? '', scope === 'panel');
  if (search) query = query.or(search);
  // Date inputs are Havana calendar days ('YYYY-MM-DD'); raw strings would
  // be read as UTC midnight (4-5h off Cuba's day).
  if (filters.dateFrom) {
    query = query.gte('created_at', havanaDayRangeUtc(filters.dateFrom).start.toISOString());
  }
  if (filters.dateTo) {
    query = query.lt('created_at', havanaDayRangeUtc(filters.dateTo).end.toISOString());
  }
  if (filters.isActive !== undefined) {
    query = query.eq('is_active', filters.isActive);
  }
  return query;
}

/** A users-list row with a placeholder address (phone_<n>@tricigo.app) shown as no email. */
function panelUserRow(row: Record<string, unknown>): User {
  return { ...row, email: realEmail(row.email as string | null | undefined) } as unknown as User;
}

type GiftTab = 'all' | 'gift' | 'reversed';
type ReceiptFilters = { search?: string };
type ReceiptRow = {
  id: string;
  receipt_no: string;
  payment_intent_id: string;
  user_id: string;
  usd_charged: string;
  fee_usd: string;
  net_usd: string;
  tc_credited: string;
  exchange_rate: string;
  cup_equivalent: string;
  card_brand: string | null;
  card_last4: string | null;
  pdf_storage_path: string | null;
  pdf_generated_at: string | null;
  email_sent_at_user: string | null;
  email_sent_at_admin: string | null;
  created_at: string;
  user: { full_name: string | null; email: string | null; phone: string | null; is_test?: boolean } | null;
};

const GIFT_COLUMNS = 'id, from_user_id, to_user_id, amount, transaction_id, note, kind, ' +
  'reversed_at, reversed_by, reversal_of, created_at, ' +
  'from_user:users!wallet_transfers_from_user_id_fkey(id, full_name, phone), ' +
  'to_user:users!wallet_transfers_to_user_id_fkey(id, full_name, phone)';
const RECEIPT_COLUMNS = 'id, receipt_no, payment_intent_id, user_id, usd_charged, fee_usd, net_usd, ' +
  'tc_credited, exchange_rate, cup_equivalent, card_brand, card_last4, ' +
  'pdf_storage_path, pdf_generated_at, email_sent_at_user, email_sent_at_admin, ' +
  'created_at, ' +
  'user:users!wallet_receipts_user_id_fkey(full_name, email, phone, is_test)';

function giftsQuery(tab: GiftTab = 'all', head = false) {
  const table = getSupabaseClient().from('wallet_transfers');
  const query = head ? table.select('id', exactHead) : table.select(GIFT_COLUMNS);
  if (tab === 'gift') return query.eq('kind', 'gift').is('reversed_at', null);
  if (tab === 'reversed') return query.or('reversed_at.not.is.null,kind.eq.gift_reversal');
  return query;
}

function receiptsQuery(filters: ReceiptFilters, mode: 'rows' | 'head' | 'money') {
  const table = getSupabaseClient().from('wallet_receipts');
  const query = mode === 'rows' ? table.select(RECEIPT_COLUMNS)
    : mode === 'head' ? table.select('id', exactHead)
    // TG-143 (decision E3, default): the sums leave out test accounts; the list shows them marked.
    : table.select('usd_charged,tc_credited,user:users!wallet_receipts_user_id_fkey!inner(is_test)', { count: 'exact' })
      .eq('user.is_test', false);
  const term = filters.search?.trim();
  if (!term) return query;
  const value = postgrestQuote('%' + escapeLikePattern(term) + '%');
  return query.or('receipt_no.ilike.' + value + ',stripe_payment_intent_id.ilike.' + value);
}

// numeric(10,2) fits in safe integer cents even across 1,000 receipts.
function receiptCents(value: unknown) {
  const match = /^(-?)(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return NaN;
  return (match[1] ? -1 : 1) * (Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0')));
}

export interface LedgerFilters {
  type?: LedgerTransaction['type'];
  status?: LedgerTransaction['status'];
  dateFrom?: string;
  dateTo?: string;
  reference?: string;
}

export function validLedgerReference(value: string) {
  return !value || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

// Each entry's wallet owner, so the ledger can say whose money moved (TG-145 part A).
const LEDGER_WITH_OWNERS =
  '*, ledger_entries!ledger_entries_transaction_id_fkey(amount, account:wallet_accounts!ledger_entries_account_id_fkey(user_id, owner:users!wallet_accounts_user_id_fkey(full_name, phone, email)))';

function ledgerQuery(filters: LedgerFilters, head = false) {
  if (filters.reference && !validLedgerReference(filters.reference)) throw new Error('invalid_reference');
  const table = getSupabaseClient().from('ledger_transactions');
  let query = head ? table.select('id', exactHead) : table.select(LEDGER_WITH_OWNERS);
  if (filters.type) query = query.eq('type', filters.type);
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.reference) query = query.eq('reference_id', filters.reference);
  if (filters.dateFrom) query = query.gte('created_at', havanaDayRangeUtc(filters.dateFrom).start.toISOString());
  if (filters.dateTo) query = query.lt('created_at', havanaDayRangeUtc(filters.dateTo).end.toISOString());
  return query;
}

function pendingQuery(head = false) {
  const table = getSupabaseClient().from('wallet_recharge_requests');
  const requester = 'users!wallet_recharge_requests_user_id_fkey!inner(full_name)';
  const query = head ? table.select('id, ' + requester, exactHead) : table.select('*, ' + requester);
  return query.eq('status', 'pending');
}

function ledgerRow(tx: Record<string, unknown>) {
  type Participant = NonNullable<LedgerTransaction['participants']>[number];
  const entries = Array.isArray(tx.ledger_entries)
    ? (tx.ledger_entries as Array<{ amount: number | string; account?: Participant | null }>)
    : [];
  // The creator can be a staff member. A transfer can involve several wallets per person.
  const participants = new Map<string, Participant>();
  for (const { account } of entries) {
    if (account?.user_id) participants.set(account.user_id, account);
  }
  // Gross magnitude moved = sum of the positive (credit) legs. For a
  // balanced double-entry txn this equals one leg's magnitude; for a
  // multi-leg txn (e.g. transfer + commission split) it reflects the full
  // amount instead of just the largest single leg (max-abs hid that).
  const amounts = entries.map((e) => Number(e.amount) || 0);
  const credited = amounts.reduce((sum, a) => (a > 0 ? sum + a : sum), 0);
  // Some have only debits (the refund of a recharge, an adjustment that takes money away): what
  // left, with its sign. The sum of the credits was 0, and nothing else in the row said how much.
  const amount = credited || amounts.reduce((sum, a) => sum + a, 0);
  const { ledger_entries: _entries, ...rest } = tx;
  return { ...rest, amount, participants: [...participants.values()] } as LedgerTransaction;
}

function rechargeRow(row: Record<string, unknown>) {
  const usr = row.users as Record<string, string> | undefined;
  return {
    ...(row as unknown as WalletRechargeRequest),
    user_name: usr?.full_name ?? 'Desconocido',
  };
}

export interface RecordWalletEntry {
  id: string;
  account_id: string;
  transaction_id: string;
  amount: number;
  balance_after: number;
  created_at: string;
  transaction: { id: string; type: string; status: string; reference_type: string | null; reference_id: string | null; description: string | null; created_at: string } | null;
}

/**
 * RLS answers an update of somebody without permission with no row and no error: a role that changed
 * with the page open, or a session closed in another tab. Without this, the panel says it was saved.
 * The panel has the words for the code (`ops_errors.NOTHING_WRITTEN`).
 */
function requireWrittenRow(rows: unknown[] | null): void {
  if (rows?.length) return;
  throw new AppError('The update wrote no row', 'NOTHING_WRITTEN', 400);
}

export interface AreaWeatherStatus {
  area: string; name: string; condition: string; description: string; temp: number;
  multiplier: number; lastCheck: string | null; surgeActive: boolean;
  manualUntil: string | null; manualMultiplier: number; manualAvailable: boolean;
}


export const adminService = {
  async getAdminTransactionsPage(options: PanelPageOptions<LedgerFilters>) {
    return readPage(ledgerQuery(options.filters ?? {}), options, ['created_at'], ledgerRow);
  },

  getAdminTransactionsTotal(filters: LedgerFilters = {}, signal?: AbortSignal) {
    return exactTotal(() => ledgerQuery(filters, true), signal);
  },

  getPendingRechargesPage(options: PanelPageOptions<unknown>) {
    return readPage(pendingQuery(), options, ['created_at', 'amount'], rechargeRow);
  },

  getPendingRechargesTotal(_filters: unknown = {}, signal?: AbortSignal) {
    return exactTotal(() => pendingQuery(true), signal);
  },

  getGiftsPage(options: PanelPageOptions<{ tab?: GiftTab }>) {
    return readPage<WalletTransfer>(giftsQuery(options.filters?.tab), options, ['created_at']);
  },

  getGiftsTotal(filters: { tab?: GiftTab } = {}, signal?: AbortSignal) {
    return exactTotal(() => giftsQuery(filters.tab, true), signal);
  },

  getReceiptsPage(options: PanelPageOptions<ReceiptFilters>) {
    return readPage<ReceiptRow>(receiptsQuery(options.filters ?? {}, 'rows'), options, ['created_at'], undefined, 50);
  },

  getReceiptsTotal(filters: ReceiptFilters = {}, signal?: AbortSignal) {
    return exactTotal(() => receiptsQuery(filters, 'head'), signal);
  },

  getReceiptPdfTotal(filters: ReceiptFilters, signal?: AbortSignal) {
    return exactTotal(() => receiptsQuery(filters, 'head').not('pdf_storage_path', 'is', null), signal);
  },

  async getReceiptSums(filters: ReceiptFilters, signal?: AbortSignal) {
    try {
      const query = receiptsQuery(filters, 'money').range(0, 999);
      const { data, count, error } = await (signal ? query.abortSignal(signal) : query);
      // Only this GET's count proves completeness. The separate HEAD may be older.
      if (signal?.aborted || error || !Array.isArray(data) || count == null || count > 1000 || count !== data.length) return null;
      let usd = 0;
      let tc = 0;
      for (const row of data as unknown as Pick<ReceiptRow, 'usd_charged' | 'tc_credited'>[]) {
        usd += receiptCents(row.usd_charged);
        tc += receiptCents(row.tc_credited);
      }
      return Number.isSafeInteger(usd) && Number.isSafeInteger(tc) ? { usd: usd / 100, tc: tc / 100 } : null;
    } catch {
      return null;
    }
  },

  getUsersPage(options: PanelPageOptions<UserListFilters>) {
    return readPage<User>(usersQuery(options.filters ?? {}), options, ['created_at', 'full_name'], panelUserRow);
  },

  getUsersTotal(filters: UserListFilters = {}, signal?: AbortSignal) {
    return exactTotal(() => usersQuery(filters, true), signal);
  },

  /**
   * Get dashboard metrics.
   */
  async getDashboardMetrics(): Promise<DashboardMetrics> {
    const supabase = getSupabaseClient();
    // The vehicle queue's number comes from 00745 (ops_vehicles_to_review), read at the same time.
    // Before 00745 is applied (PGRST202), or when that read fails, it is not known and the rest of
    // the metrics still show.
    // The disputes are counted on the panel view, which every role that opens /disputes reads
    // (marketing has no policy on the table: it would count 0).
    const [metrics, vehicles, disputes, parcels] = await Promise.all([
      supabase.rpc('get_admin_dashboard_metrics'),
      supabase.rpc('ops_vehicles_to_review'),
      supabase.from('panel_ride_disputes').select('id', exactHead).eq('status', 'open'),
      supabase.rpc('admin_open_business_parcels'),
    ]);
    if (metrics.error) throw metrics.error;
    return {
      ...parseDashboardMetrics(Array.isArray(metrics.data) ? metrics.data[0] : metrics.data),
      vehicles_to_review: vehicles?.error ? null : countOrNull(vehicles?.data),
      open_disputes: disputes?.error ? null : countOrNull(disputes?.count),
      parcels_to_decide: parcelsToDecide(parcels),
    };
  },

  /**
   * Get drivers by verification status.
   */
  async getDriversByStatus(
    status: DriverStatus,
    page = 0,
    pageSize = 20,
  ): Promise<DriverProfileWithUser[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from('driver_profiles')
      .select('*, users!inner(full_name, phone, email), vehicles(type, plate_number)')
      .eq('status', status)
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return data as DriverProfileWithUser[];
  },

  /**
   * Return the user_ids of every approved driver. Used to broadcast
   * invitations (e.g. the WhatsApp drivers group) to the whole approved
   * fleet. Not paginated — the fleet is small enough to fetch at once.
   * driver_profiles.user_id references users.id.
   */
  async getApprovedDriverUserIds(): Promise<string[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('driver_profiles')
      .select('user_id')
      .eq('status', 'approved');
    if (error) throw error;
    return (data ?? [])
      .map((r: { user_id: string | null }) => r.user_id)
      .filter((id): id is string => !!id);
  },

  /**
   * Get all drivers awaiting admin review.
   * Includes sign-ups nobody finished (pending_verification); the approval queue is under_review.
   */
  async getPendingDrivers(
    page = 0,
    pageSize = 20,
  ): Promise<DriverProfileWithUser[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from('driver_profiles')
      .select('*, users!inner(full_name, phone, email), vehicles(type, plate_number)')
      .in('status', ['pending_verification', 'under_review'])
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return data as DriverProfileWithUser[];
  },

  /**
   * Get all drivers with optional filters and pagination.
   */
  async getAllDrivers(
    page = 0,
    pageSize = 20,
    filters: {
      status?: string;
      search?: string;
      ratingMin?: number;
      vehicleType?: string;
      cityId?: string;
    } = {},
  ): Promise<DriverProfileWithUser[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    // vehicles!inner only while filtering by type — otherwise drivers without
    // a vehicle row would drop out of the unfiltered list. The filter must be
    // server-side: the previous client-side filter ran AFTER .range(), so
    // each page of 20 shrank to however many matched and pagination broke.
    const vehicleSelect = filters.vehicleType
      ? 'vehicles!inner(type, plate_number)'
      : 'vehicles(type, plate_number)';
    let query = supabase
      .from('driver_profiles')
      .select(`*, users!inner(full_name, phone, email), ${vehicleSelect}`)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (filters.status && filters.status !== 'all') {
      query = query.eq('status', filters.status);
    }
    if (filters.search) {
      query = query.ilike('users.full_name', `%${escapeLikePattern(filters.search)}%`);
    }
    if (filters.ratingMin !== undefined && filters.ratingMin > 0) {
      query = query.gte('rating_avg', filters.ratingMin);
    }
    if (filters.cityId) {
      query = query.eq('city_id', filters.cityId);
    }
    if (filters.vehicleType) {
      query = query.eq('vehicles.type', filters.vehicleType);
    }

    const { data, error } = await query;
    if (error) throw error;

    return data as DriverProfileWithUser[];
  },

  /**
   * Get full driver detail: profile + vehicle + documents.
   */
  async getDriverDetail(driverId: string) {
    const supabase = getSupabaseClient();

    const [profileRes, vehiclesRes, documentsRes] = await Promise.all([
      // The work wallet comes in the same request (it used to be a second one,
      // after this one returned). wallet_accounts has two keys to users (user_id
      // and frozen_by), so the embed names the one to follow.
      supabase
        .from('driver_profiles')
        .select(
          '*, users!inner(full_name, phone, email, is_active, wallet_accounts!wallet_accounts_user_id_fkey(account_type, balance, held_balance, is_active, is_frozen, frozen_reason))',
        )
        .eq('id', driverId)
        // Only the work wallet comes back; the embed filter does not drop the profile.
        .eq('users.wallet_accounts.account_type', 'tricicoin')
        .single(),
      optionalRead(supabase
        .from('vehicles')
        .select('*')
        .eq('driver_id', driverId)
        .eq('is_active', true)
        .limit(1)),
      optionalRead(supabase
        .from('driver_documents')
        .select('*', { count: 'exact' })
        .eq('driver_id', driverId)
        .order('uploaded_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(100)),
    ]);

    if (profileRes.error) throw profileRes.error;

    type DriverWallet = {
      balance: number;
      held_balance: number;
      is_active: boolean;
      is_frozen: boolean;
      frozen_reason: string | null;
    };
    const raw = profileRes.data as DriverProfile & {
      users: {
        full_name: string;
        phone: string;
        email: string | null;
        is_active?: boolean;
        wallet_accounts?: (DriverWallet & { account_type: string })[] | null;
      };
    };
    const scoreEventsRes = await optionalRead(supabase.from('driver_score_events').select('*')
      .eq('driver_id', raw.user_id).order('created_at', { ascending: false }).limit(20));
    const { wallet_accounts: wallets, ...userFields } = raw.users ?? ({} as typeof raw.users);
    const profile = { ...raw, users: userFields } as DriverProfile & {
      users: { full_name: string; phone: string; email: string | null; is_active?: boolean };
    };

    // Driver's LIVE work wallet (single-wallet model: 'tricicoin' — the
    // account the accept-ride commission gate checks, 00300/00340). The admin
    // adjusts THIS wallet via "Ajustar saldo TC", so surface its balance here
    // instead of leaving the admin to top up blind. Tolerate a driver who has
    // no wallet row yet (null).
    const work = (wallets ?? []).find((w) => w.account_type === 'tricicoin');
    const wallet: DriverWallet | null = work
      ? {
          balance: work.balance,
          held_balance: work.held_balance,
          is_active: work.is_active,
          is_frozen: work.is_frozen,
          frozen_reason: work.frozen_reason,
        }
      : null;

    // Keep only the most recent document per document_type.
    // Drivers may re-upload (e.g. after rejection or earlier failures), which
    // leaves stale rows in the table. The admin UI should only see the latest.
    const allDocs = (documentsRes.data as DriverDocument[]) ?? [];
    const latestByType = new Map<string, DriverDocument>();
    for (const doc of allDocs) {
      // Rows come back ordered by uploaded_at DESC, so the first occurrence per type is the latest.
      if (!latestByType.has(doc.document_type)) {
        latestByType.set(doc.document_type, doc);
      }
    }

    return {
      profile,
      vehicle: (vehiclesRes.data?.[0] as Vehicle) ?? null,
      wallet,
      documents: Array.from(latestByType.values()),
      documentsUnavailable: !!documentsRes.error,
      documentsIncomplete: !!documentsRes.error || documentsRes.count == null || documentsRes.count > allDocs.length,
      scoreEventsUnavailable: !!scoreEventsRes.error,
      scoreEvents: (scoreEventsRes.data as DriverScoreEvent[]) ?? [],
    };
  },

  /**
   * Signed URLs for several driver documents in one request (the driver page
   * used to sign each document separately). Maps each path to its URL, or to
   * null when that file could not be signed.
   */
  async getDocumentUrls(storagePaths: string[]): Promise<Record<string, string | null>> {
    if (storagePaths.length === 0) return {};
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.storage
      .from('driver-documents')
      .createSignedUrls(storagePaths, 3600);
    if (error) throw error;
    const urls: Record<string, string | null> = {};
    for (const item of data ?? []) {
      if (item.path) urls[item.path] = item.error || !item.signedUrl ? null : item.signedUrl;
    }
    return urls;
  },

  /**
   * Get a signed URL for a driver document in Storage.
   */
  async getDocumentUrl(storagePath: string): Promise<string> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.storage
      .from('driver-documents')
      .createSignedUrl(storagePath, 3600);
    if (error) throw error;
    return data.signedUrl;
  },

  /**
   * Upload a driver document on behalf of a driver (admin and operator action), when the driver
   * cannot upload it themselves. storage-upload stores the file and ops_add_driver_document
   * records it unverified (00672).
   */
  async uploadDriverDocumentAsAdmin(
    driverId: string,
    documentType: string,
    file: File,
  ): Promise<DriverDocument> {
    return onboardingService.addDocument(driverId, documentType, file);
  },

  /**
   * Driver T&C-acceptance contract (migration 00405). Resolves null only when
   * the read succeeded and the driver has no contract. Any failure (refused
   * read, missing table, no connection) throws, so the panel never presents a
   * failed read as a driver without a contract (TG-271).
   */
  async getDriverContract(driverId: string): Promise<DriverContract | null> {
    let result: { data: unknown; error: { code?: string; message?: string } | null };
    try {
      const supabase = getSupabaseClient();
      result = await supabase
        .from('driver_contracts')
        .select('*')
        .eq('driver_id', driverId)
        .maybeSingle();
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        err instanceof Error ? err.message : 'Contract read failed',
        CONTRACT_READ_FAILED,
        500,
      );
    }
    const { data, error } = result;
    if (error) {
      if (isPostgrestTransportError(error)) throw new NetworkError();
      throw new AppError(error.message ?? 'Contract read failed', CONTRACT_READ_FAILED, 500, {
        code: error.code,
      });
    }
    return (data as DriverContract) ?? null;
  },

  /**
   * Signed URL for a contract PDF in the private `driver-contracts`
   * bucket (admin storage RLS read; mirrors getReceiptSignedUrl).
   */
  async getContractSignedUrl(storagePath: string, expirySec = 3600): Promise<string> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.storage
      .from('driver-contracts')
      .createSignedUrl(storagePath, expirySec);
    if (error) throw error;
    return data.signedUrl;
  },

  /**
   * Generate (or force-regenerate) a driver's contract through the
   * generate-driver-contract EF. The EF authorizes the caller as
   * admin/super_admin from the session JWT, builds the ES/RO PDFs,
   * stores them and sends the emails. Returns the fresh contract row, or null
   * when the contract was generated but could not be read back.
   */
  async generateDriverContract(driverId: string, force = false): Promise<DriverContract | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.functions.invoke('generate-driver-contract', {
      body: { driver_id: driverId, force },
    });
    if (error) throw error;
    const payload = data as { ok?: boolean; error?: string } | null;
    if (payload?.error) throw new Error(payload.error);
    // The contract exists now; null only means it could not be read back.
    return this.getDriverContract(driverId).catch(() => null);
  },

  /**
   * Get all users with pagination and optional filters.
   */
  async getUsers(
    page = 0,
    pageSize = 20,
    filters: UserListFilters = {},
  ): Promise<User[]> {
    const from = page * pageSize;
    const query = usersQuery(filters, false, 'legacy')
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);

    const { data, error } = await query;
    if (error) throw error;
    return data as User[];
  },

  /**
   * Get all rides with advanced filters.
   */
  async getRides(
    filters: RideListFilters = {},
    page = 0,
    pageSize = 20,
  ): Promise<Ride[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const query = applyRideListFilters(
      supabase
        .from('rides')
        .select<string, ProjectedRide>(RIDE_COLUMNS)
        .order('created_at', { ascending: false })
        .range(from, to),
      filters,
    );

    const { data, error } = await query;
    if (error) throw error;
    return data as unknown as Ride[];
  },

  /**
   * Get audit log entries.
   */
  async getAuditLog(page = 0, pageSize = 50): Promise<AuditLog[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from('audit_log')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return data as AuditLog[];
  },

  async getAdminActions(page = 0, pageSize = 50, filters: AuditFilters = {}): Promise<AdminAction[]> {
    const from = page * pageSize;
    const { data, error } = await auditQuery(filters)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    return (data ?? []) as AdminAction[];
  },

  getAuditMovements,

  getAdminActionsPage(options: PanelPageOptions<AuditFilters>) {
    return readPage<AdminAction>(auditQuery(options.filters), options, ['created_at']);
  },

  getAdminActionsTotal(filters: AuditFilters, signal?: AbortSignal) {
    return exactTotal(() => auditQuery(filters, true), signal);
  },

  async searchAuditPeople(input: string, signal?: AbortSignal): Promise<AuditPerson[]> {
    const name = input.trim();
    // PostgREST converts stars to LIKE wildcards even inside escaped patterns.
    if (name.length < 2 || name.includes('*') || signal?.aborted) return [];
    const query = getSupabaseClient().from('users').select('id,full_name,role')
      .ilike('full_name', '%' + escapeLikePattern(name) + '%')
      .order('full_name').order('id').limit(11);
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw error;
    return (data ?? []) as AuditPerson[];
  },

  /**
   * Get wallet system stats for admin overview.
   */
  async getWalletStats(signal?: AbortSignal) {
    const supabase = getSupabaseClient();
    const query = supabase.rpc('get_admin_wallet_stats');
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (signal && (row?.total_in_circulation == null || !Number.isFinite(Number(row.total_in_circulation)))) {
      throw new Error('Missing circulation');
    }
    return (row ?? {
      total_in_circulation: 0,
      pending_redemptions_count: 0,
      pending_redemptions_amount: 0,
    }) as {
      total_in_circulation: number;
      pending_redemptions_count: number;
      pending_redemptions_amount: number;
    };
  },

  /**
   * Get platform earnings snapshot (balance + today/week/month + rate).
   *
   * Backed by the `get_platform_earnings` RPC (migration 00149). The
   * RPC returns a scalar record so Supabase serializes it as either a
   * 1-row array or a single tuple depending on client version —
   * normalize both shapes into a plain object so callers don't have
   * to care.
   */
  async getPlatformEarnings(): Promise<{
    platform_balance: number;
    earnings_today: number;
    earnings_this_week: number;
    earnings_this_month: number;
    commission_rate: number;
  }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_platform_earnings');
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    const amount = (key: string): number => {
      const value = row?.[key];
      if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) {
        throw new Error(`Platform earnings unavailable: ${key}`);
      }
      return Number(value);
    };
    return {
      platform_balance: amount('platform_balance'),
      earnings_today: amount('earnings_today'),
      earnings_this_week: amount('earnings_this_week'),
      earnings_this_month: amount('earnings_this_month'),
      commission_rate: Number(row?.commission_rate ?? 0.15),
    };
  },

  /**
   * Get all ledger transactions for admin view.
   */
  async getAdminTransactions(
    page = 0,
    pageSize = 20,
  ): Promise<LedgerTransaction[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    // PASS #3 ADMIN-LEDGER-AMOUNT: ledger_transactions has no amount column
    // (the amounts live in double-entry ledger_entries). Join them and surface
    // the gross transaction magnitude (max abs of the entries) so the admin
    // ledger shows a "Monto" and the CSV export is not blank.
    const { data, error } = await supabase
      .from('ledger_transactions')
      .select(LEDGER_WITH_OWNERS)
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return (data ?? []).map(ledgerRow);
  },

  // ==================== SERVICE TYPE CONFIGS ====================

  async getServiceTypeConfigs(): Promise<ServiceTypeConfig[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('service_type_configs')
      .select('*')
      .order('slug');
    if (error) throw error;
    return data as ServiceTypeConfig[];
  },

  async updateServiceTypeConfig(
    id: string,
    updates: Partial<Pick<ServiceTypeConfig,
      'name_es' | 'name_en' | 'base_fare_cup' | 'per_km_rate_cup' |
      'per_minute_rate_cup' | 'min_fare_cup' | 'per_wait_minute_rate_cup' |
      'max_passengers' | 'icon_name' | 'is_active'
    >>,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    // 00441: keep USD anchors in sync so the FX recompute doesn't revert edits.
    const anchored = await withUsdAnchors(updates as Record<string, unknown>);
    const { data, error } = await supabase
      .from('service_type_configs')
      .update({ ...anchored, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id');
    if (error) throw error;
    requireWrittenRow(data);
  },

  // ==================== PRICING RULES ====================

  async getPricingRules(): Promise<PricingRule[]> {
    const { data, error } = await getSupabaseClient()
      .from('pricing_rules')
      .select('*')
      .order('service_type')
      .order('id');
    if (error) throw error;
    return data as PricingRule[];
  },

  async updatePricingRule(
    id: string,
    updates: Partial<Pick<PricingRule,
      'base_fare_cup' | 'per_km_rate_cup' | 'per_minute_rate_cup' | 'min_fare_cup' | 'is_active' |
      'time_window_start' | 'time_window_end' | 'day_of_week'
    >>,
    /**
     * What the minimum was checked against. The band is only written while it still has it: another
     * administrator can lower it, or turn it on, after this one read it.
     */
    seen?: Pick<PricingRule, 'min_fare_cup' | 'is_active'>,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    // 00441: keep USD anchors in sync so the FX recompute doesn't revert edits.
    const anchored = await withUsdAnchors(updates as Record<string, unknown>);
    const write = supabase
      .from('pricing_rules')
      .update({ ...anchored, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (!seen) {
      const { error } = await write;
      if (error) throw error;
      return;
    }
    const { data, error } = await write
      .eq('min_fare_cup', seen.min_fare_cup)
      .eq('is_active', seen.is_active)
      .select('id');
    if (error) throw error;
    if (!data?.length) throw new AppError('The price band changed since it was read', 'PRICING_RULE_CHANGED', 409);
  },

  async createPricingRule(
    rule: Pick<PricingRule,
      'service_type' | 'base_fare_cup' | 'per_km_rate_cup' | 'per_minute_rate_cup' | 'min_fare_cup'
    > & {
      zone_id?: string | null;
      is_active?: boolean;
      time_window_start?: string | null;
      time_window_end?: string | null;
      day_of_week?: number[] | null;
    },
  ): Promise<void> {
    const supabase = getSupabaseClient();
    // 00441: anchor the new rule's CUP rates in USD on creation too.
    const anchored = await withUsdAnchors(rule as Record<string, unknown>);
    const { error } = await supabase
      .from('pricing_rules')
      .insert(anchored);
    if (error) throw error;
  },

  async deletePricingRule(id: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('pricing_rules')
      .delete()
      .eq('id', id);
    if (error) throw error;
  },

  // ==================== WEATHER STATUS ====================

  async getWeatherStatus(): Promise<{
    condition: string;
    description: string;
    temp: number;
    multiplier: number;
    lastCheck: string | null;
    surgeActive: boolean;
    /** When the rain declared by hand ends (00775); null when it is off or already over. */
    manualUntil: string | null;
    /** What the rain declared by hand charges (weather_manual_surge_multiplier, 1.7 by default). */
    manualMultiplier: number;
    /** False until 00775 is applied (its key is not there yet): the panel then hides the button. */
    manualAvailable: boolean;
  }> {
    const supabase = getSupabaseClient();

    // Havana keeps the legacy multiplier and last check in platform_config
    // for installed apps and the previous weather writer. The rain
    // declared by hand has its own two keys (00775, set_manual_rain_surge).
    const { data: rows, error } = await supabase
      .from('platform_config')
      .select('key, value')
      .in('key', ['weather_last_check', 'weather_surge_multiplier', 'weather_manual_surge_until', 'weather_manual_surge_multiplier']);
    // The defaults below are for keys that are not there, never for a read that failed.
    if (error) throw error;
    const map = new Map((rows ?? []).map((r: { key: string; value: unknown }) => [r.key, r.value]));

    const readNumber = (raw: unknown, fallback: number) => {
      const parsed = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').replace(/"/g, ''));
      return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    };
    const multiplier = readNumber(map.get('weather_surge_multiplier'), 1.0);
    const surgeActive = multiplier > 1.0;
    const manualMultiplier = readNumber(map.get('weather_manual_surge_multiplier'), 1.7);
    const rawUntil = map.get('weather_manual_surge_until');
    // Postgres writes microseconds; JavaScript dates are only sure to parse milliseconds.
    const untilMs = typeof rawUntil === 'string' ? Date.parse(rawUntil.replace(/(\.\d{3})\d+/, '$1')) : NaN;
    const manualUntil = Number.isFinite(untilMs) && untilMs > serverNowMs() ? new Date(untilMs).toISOString() : null;
    // 00775 inserts weather_manual_surge_until (as JSON null) together with set_manual_rain_surge.
    const manualAvailable = map.has('weather_manual_surge_until');
    const manual = { manualUntil, manualMultiplier, manualAvailable };

    const rawCheck = map.get('weather_last_check');
    if (rawCheck == null || rawCheck === 'null') {
      return { condition: 'unknown', description: 'No data', temp: 0, multiplier, lastCheck: null, surgeActive, ...manual };
    }

    try {
      const parsed = typeof rawCheck === 'string' ? JSON.parse(rawCheck) : rawCheck;
      return {
        condition: parsed.condition ?? 'unknown',
        description: parsed.description ?? '',
        temp: parsed.temp ?? 0,
        multiplier,
        lastCheck: parsed.checked_at ?? null,
        surgeActive,
        ...manual,
      };
    } catch {
      return { condition: 'unknown', description: 'Parse error', temp: 0, multiplier, lastCheck: null, surgeActive, ...manual };
    }
  },

  /** Havana's legacy keys remain authoritative until every weather writer is deployed. */
  async getAreaWeatherStatuses(): Promise<AreaWeatherStatus[]> {
    const [havana, response] = await Promise.all([
      this.getWeatherStatus(), getSupabaseClient().rpc('get_area_weather_status'),
    ]);
    if (response.error && response.error.code !== 'PGRST202') throw response.error;
    const rows = Array.isArray(response.data) ? response.data as Partial<AreaWeatherStatus>[] : [];
    return [
      { area: 'habana', name: 'La Habana', ...havana },
      ...rows.filter(r => r.area && r.area !== 'habana').map(r => ({
        area: r.area!, name: r.name ?? r.area!, condition: r.condition ?? 'unknown', description: r.description ?? '',
        temp: Number(r.temp) || 0, multiplier: Number(r.multiplier) || 1, lastCheck: r.lastCheck ?? null,
        surgeActive: Number(r.multiplier) > 1, manualAvailable: true, manualMultiplier: havana.manualMultiplier,
        manualUntil: r.manualUntil && Date.parse(r.manualUntil.replace(/(\.\d{3})\d+/, '$1')) > serverNowMs()
          ? new Date(r.manualUntil.replace(/(\.\d{3})\d+/, '$1')).toISOString() : null,
      })),
    ];
  },

  /**
   * TG-168 (00775): the panel's "Está lloviendo" button. Declares rain for `hours` (1 to 6), or
   * turns it off with 0. The server lets only admins, super admins and operators do it, and
   * records who did in admin_actions. Returns when it ends (null when off).
   */
  async setManualRainSurge(hours: number, area = 'habana'): Promise<{ until: string | null; multiplier: number }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('set_manual_rain_surge', area === 'habana' ? { p_hours: hours } : { p_hours: hours, p_area: area });
    // RPC_MISSING (PGRST202) tells the panel that 00775 is not applied yet.
    if (error) throw adminRpcError(error, 'set_manual_rain_surge');
    const result = (data ?? {}) as { until?: string | null; multiplier?: number | string };
    const multiplier = Number(result.multiplier);
    return { until: result.until ?? null, multiplier: Number.isFinite(multiplier) ? multiplier : 1.7 };
  },

  // ==================== AUTO-ADMIN ====================

  async getLiveMetrics(): Promise<{
    searching_rides: number;
    in_progress_rides: number;
    online_drivers: number;
  }> {
    const supabase = getSupabaseClient();

    const [searchingRes, inProgressRes, driversRes] = await Promise.all([
      supabase
        .from('rides')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'searching'),
      supabase
        .from('rides')
        .select('id', { count: 'exact', head: true })
        .in('status', ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress']),
      supabase
        .from('driver_profiles')
        .select('id', { count: 'exact', head: true })
        .eq('is_online', true),
    ]);

    return {
      searching_rides: searchingRes.count ?? 0,
      in_progress_rides: inProgressRes.count ?? 0,
      online_drivers: driversRes.count ?? 0,
    };
  },

  // ==================== CHURN PREDICTION ====================

  async getDriverChurnRisk(driverProfileId: string) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('driver_churn_risk')
      .select('*')
      .eq('driver_profile_id', driverProfileId)
      .maybeSingle();
    if (error) throw error;
    return data;
  },

  async getHighChurnDrivers() {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('driver_churn_risk')
      .select('*')
      .in('risk_level', ['high', 'medium'])
      .order('churn_risk_score', { ascending: false })
      .limit(20);
    if (error) throw error;
    return data ?? [];
  },

  // ==================== LIVE MAP ====================

  async getOnlineDrivers() {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('driver_profiles')
      .select(`
        id,
        user_id,
        status,
        is_online,
        rating_avg,
        current_location,
        vehicles!inner(type)
      `)
      .eq('is_online', true)
      .eq('status', 'approved');
    if (error) throw error;

    // Parse PostGIS POINT to lat/lng + get user name
    const drivers = await Promise.all(
      (data ?? []).map(async (dp: {
        id: string;
        user_id: string;
        status: string;
        is_online: boolean;
        rating_avg: number | null;
        current_location: string | { coordinates: number[] } | null;
        vehicles?: { type: string }[];
      }) => {
        let latitude = 0;
        let longitude = 0;
        if (dp.current_location) {
          // PostGIS format: POINT(lng lat) or {x, y}
          const loc = dp.current_location;
          if (typeof loc === 'string') {
            const match = loc.match(/POINT\(([^ ]+) ([^ ]+)\)/);
            if (match) { longitude = parseFloat(match[1]!); latitude = parseFloat(match[2]!); }
          } else if (loc.coordinates) {
            longitude = loc.coordinates[0]!; latitude = loc.coordinates[1]!;
          }
        }

        // Get user name
        const { data: user } = await supabase
          .from('users')
          .select('full_name')
          .eq('id', dp.user_id)
          .single();

        return {
          id: dp.id,
          full_name: user?.full_name ?? 'Sin nombre',
          vehicle_type: dp.vehicles?.[0]?.type ?? 'auto',
          latitude,
          longitude,
          is_online: dp.is_online,
          rating_avg: dp.rating_avg ?? 0,
        };
      }),
    );

    return drivers.filter((d) => d.latitude !== 0 && d.longitude !== 0);
  },

  // ==================== ZONES ====================

  async getZones(): Promise<Omit<Zone, 'boundary'>[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('zones')
      .select('id, name, type, is_active, created_at, updated_at')
      .order('name');
    if (error) throw error;
    return data as Omit<Zone, 'boundary'>[];
  },

  async updateZone(
    id: string,
    updates: Partial<Pick<Zone, 'name' | 'is_active'>>,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('zones')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id');
    if (error) throw error;
    requireWrittenRow(data);
  },

  // ==================== PROMOTIONS ====================

  async getPromotions(page = 0, pageSize = 20): Promise<Promotion[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from('promotions')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return data as Promotion[];
  },

  async createPromotion(
    promo: Pick<Promotion, 'code' | 'type' | 'is_active' | 'valid_from'> &
      Partial<Pick<Promotion, 'discount_percent' | 'discount_fixed_cup' | 'max_uses' | 'valid_until'>>,
    adminId: string,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('promotions')
      .insert({ ...promo, created_by: adminId });
    if (error) throw error;
  },

  async updatePromotion(
    id: string,
    updates: Partial<Pick<Promotion,
      'code' | 'type' | 'discount_percent' | 'discount_fixed_cup' |
      'max_uses' | 'is_active' | 'valid_from' | 'valid_until'
    >>,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('promotions')
      .update(updates)
      .eq('id', id);
    if (error) throw error;
  },

  async deletePromotion(id: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('promotions')
      .delete()
      .eq('id', id)
      .eq('current_uses', 0);
    if (error) throw error;
  },

  // ==================== INCIDENTS ====================

  async getIncidentPage(status: string | undefined, page: number, pageSize: number) {
    let query = getSupabaseClient().from('incident_reports').select('*');
    if (status && status !== 'all') query = query.eq('status', status);
    return readPage<Record<string, unknown>>(query, { page, pageSize }, ['created_at']);
  },

  /**
   * Full detail for a single incident: the report plus resolved display names
   * for the reporter / accused / resolver, and a lightweight ride summary.
   * Returns null when the incident does not exist (caller renders not-found).
   */
  async getIncidentDetail(id: string): Promise<{
    incident: IncidentReport;
    reporter: { name: string; phone: string } | null;
    against: { name: string; phone: string } | null;
    resolver: { name: string; phone: string } | null;
    ride: { id: string; status: string; pickup_address: string; dropoff_address: string } | null;
    review: { id: string; rating: number; comment: string | null; is_visible: boolean; created_at: string } | null;
  } | null> {
    const supabase = getSupabaseClient();

    const { data, error } = await supabase
      .from('incident_reports')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;

    const incident = data as IncidentReport;

    // Resolve reporter / accused / resolver names in a single query.
    const userIds = [incident.reported_by, incident.against_user_id, incident.resolved_by]
      .filter((v): v is string => Boolean(v));
    const userMap: Record<string, { name: string; phone: string }> = {};
    if (userIds.length > 0) {
      const { data: users } = await supabase
        .from('users')
        .select('id, full_name, phone')
        .in('id', userIds);
      for (const u of (users ?? []) as { id: string; full_name: string; phone: string }[]) {
        userMap[u.id] = { name: u.full_name, phone: u.phone };
      }
    }

    // Lightweight ride summary if the incident is tied to a ride.
    let ride: { id: string; status: string; pickup_address: string; dropoff_address: string } | null = null;
    if (incident.ride_id) {
      const { data: r } = await supabase
        .from('rides')
        .select('id, status, pickup_address, dropoff_address')
        .eq('id', incident.ride_id)
        .maybeSingle();
      if (r) ride = r as { id: string; status: string; pickup_address: string; dropoff_address: string };
    }

    // Reported review (when type='review_abuse') so the admin can see + moderate it.
    let review: { id: string; rating: number; comment: string | null; is_visible: boolean; created_at: string } | null = null;
    if (incident.type === 'review_abuse' && incident.review_id) {
      const { data: rev } = await supabase
        .from('reviews')
        .select('id, rating, comment, is_visible, created_at')
        .eq('id', incident.review_id)
        .maybeSingle();
      if (rev) review = rev as { id: string; rating: number; comment: string | null; is_visible: boolean; created_at: string };
    }

    return {
      incident,
      reporter: userMap[incident.reported_by] ?? null,
      against: incident.against_user_id ? (userMap[incident.against_user_id] ?? null) : null,
      resolver: incident.resolved_by ? (userMap[incident.resolved_by] ?? null) : null,
      ride,
      review,
    };
  },

  // ==================== COLLUSION CANCELLATION REVIEWS (Fase 2a) ====================

  /**
   * Re-run the collusion detector (repeated-pair signal) and enqueue/refresh
   * pending cases. Money-free; the admin still reviews each case by hand.
   * Returns the number of cases upserted.
   */
  async runCollusionDetection(): Promise<number> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('detect_collusion_reviews');
    if (error) throw error;
    return (data as number) ?? 0;
  },

  /** Paginated queue of cancellation-review cases, worst score first. */
  async getCancellationReviews(status?: string, page = 0, pageSize = 20) {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;
    let query = supabase
      .from('cancellation_reviews')
      .select('*')
      .order('risk_score', { ascending: false })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (status && status !== 'all') query = query.eq('status', status);
    const { data, error } = await query;
    if (error) throw error;
    const rows = (data ?? []) as Record<string, unknown>[];

    // Resolve driver (via driver_profiles.user_id) and customer display names.
    const driverIds = [...new Set(rows.map((r) => r.driver_id as string).filter(Boolean))];
    const customerIds = [...new Set(rows.map((r) => r.customer_id as string).filter(Boolean))];
    const driverName: Record<string, string> = {};
    if (driverIds.length) {
      const { data: dps } = await supabase.from('driver_profiles').select('id, user_id').in('id', driverIds);
      const uids = [...new Set(((dps ?? []) as { user_id: string }[]).map((d) => d.user_id).filter(Boolean))];
      const uName: Record<string, string> = {};
      if (uids.length) {
        const { data: us } = await supabase.from('users').select('id, full_name').in('id', uids);
        for (const u of (us ?? []) as { id: string; full_name: string }[]) uName[u.id] = u.full_name;
      }
      for (const d of (dps ?? []) as { id: string; user_id: string }[]) driverName[d.id] = uName[d.user_id] ?? '';
    }
    const custName: Record<string, string> = {};
    if (customerIds.length) {
      const { data: cs } = await supabase.from('users').select('id, full_name').in('id', customerIds);
      for (const c of (cs ?? []) as { id: string; full_name: string }[]) custName[c.id] = c.full_name;
    }
    return rows.map((r) => ({
      ...r,
      driver_name: driverName[r.driver_id as string] ?? null,
      customer_name: custName[r.customer_id as string] ?? null,
    }));
  },

  /** Full detail for one review: names + the rides that form the pattern. */
  async getCancellationReviewDetail(id: string) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.from('cancellation_reviews').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const review = data as Record<string, unknown>;

    let driver: { name: string; phone: string } | null = null;
    const { data: dp } = await supabase.from('driver_profiles').select('user_id').eq('id', review.driver_id as string).maybeSingle();
    if (dp) {
      const { data: du } = await supabase.from('users').select('full_name, phone').eq('id', (dp as { user_id: string }).user_id).maybeSingle();
      if (du) driver = { name: (du as { full_name: string }).full_name, phone: (du as { phone: string }).phone };
    }
    let customer: { name: string; phone: string } | null = null;
    const { data: cu } = await supabase.from('users').select('full_name, phone').eq('id', review.customer_id as string).maybeSingle();
    if (cu) customer = { name: (cu as { full_name: string }).full_name, phone: (cu as { phone: string }).phone };

    const rideIds = (review.ride_ids as string[]) ?? [];
    let rides: Record<string, unknown>[] = [];
    if (rideIds.length) {
      const { data: rs } = await supabase
        .from('rides')
        .select('id, status, cancellation_reason_code, canceled_at, estimated_fare_cup, driver_gps_status, pickup_address, dropoff_address')
        .in('id', rideIds)
        .order('canceled_at', { ascending: false });
      rides = (rs ?? []) as Record<string, unknown>[];
    }
    return { review, driver, customer, rides };
  },

  /**
   * Apply a SOFT sanction (Fase 2a): 'dismiss' | 'warning' | 'reputation'.
   * Money/suspension/ban are Fase 2b. Admins and operators (00673); the RPC refuses a case the
   * caller is part of, and tells the driver of a warning or reputation hit from the server.
   */
  async applyCollusionSanction(reviewId: string, level: 'dismiss' | 'warning' | 'reputation', notes: string | undefined, adminId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('apply_collusion_sanction', {
      p_review_id: reviewId,
      p_level: level,
      p_notes: notes ?? null,
      p_admin_id: adminId,
    });
    if (error) throw error;
    const r = data as { success?: boolean; error?: string; driver_user_id?: string } | null;
    if (!r || r.error) throw new Error(r?.error ?? 'collusion_sanction_failed');
  },

  /** Reverse a soft sanction on appeal (undoes the reputation hit). */
  async reverseCollusionSanction(reviewId: string, adminId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('reverse_collusion_sanction', { p_review_id: reviewId, p_admin_id: adminId });
    if (error) throw error;
    const r = data as { success?: boolean; error?: string } | null;
    if (!r || r.error) throw new Error(r?.error ?? 'collusion_reverse_failed');
  },

  // ==================== FEATURE FLAGS ====================

  async getFeatureFlags(): Promise<FeatureFlag[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('feature_flags')
      .select('*')
      .order('key');
    if (error) throw error;
    return data as FeatureFlag[];
  },

  async updateFeatureFlag(
    id: string,
    updates: Partial<Pick<FeatureFlag, 'value' | 'description'>>,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('feature_flags')
      .update(updates)
      .eq('id', id);
    if (error) throw error;
  },

  async createFeatureFlag(
    flag: Pick<FeatureFlag, 'key' | 'value' | 'description'>,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('feature_flags')
      .insert(flag);
    if (error) throw error;
  },

  // ==================== USER DETAIL ====================

  /**
   * Read signed ledger entries belonging to this person and account only.
   */
  async getRecordWalletEntries(userId: string, accountType: 'customer_cash' | 'tricicoin', page = 0): Promise<{
    account: { id: string; account_type: string } | null; entries: RecordWalletEntry[];
  }> {
    const supabase = getSupabaseClient();
    const { data: account, error: walletError } = await supabase.from('wallet_accounts').select('id,account_type')
      .eq('user_id', userId).eq('account_type', accountType).maybeSingle();
    if (walletError) throw walletError;
    if (!account) return { account: null, entries: [] };
    const offset = Math.max(0, Math.floor(page)) * 20;
    const { data, error } = await supabase.from('ledger_entries')
      .select('id,account_id,transaction_id,amount,balance_after,created_at,transaction:ledger_transactions!ledger_entries_transaction_id_fkey(id,type,status,reference_type,reference_id,description,created_at)')
      .eq('account_id', account.id).order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 19);
    if (error) throw error;
    return { account, entries: (data ?? []) as unknown as RecordWalletEntry[] };
  },

  /** Full user record. Lifetime ride spend is unavailable without a complete server aggregate. */
  async getUserDetail(userId: string) {
    const supabase = getSupabaseClient();

    const [userRes, walletRes, transfersRes, penaltiesRes] = await Promise.all([
      supabase
        .from('users')
        .select('*')
        .eq('id', userId)
        .single(),
      supabase
        .from('wallet_accounts')
        .select('*')
        .eq('user_id', userId)
        .eq('account_type', 'customer_cash')
        .maybeSingle(),
      supabase
        .from('wallet_transfers')
        .select('*')
        .or(`from_user_id.eq.${userId},to_user_id.eq.${userId}`)
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('cancellation_penalties')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(10),
    ]);

    if (userRes.error) throw userRes.error;

    const user = userRes.data as User;

    const totalSpentCup = null;

    // Drivers also hold a LIVE work wallet ('tricicoin'). The adjust modal on
    // this page offers it for drivers, so fetch it too — otherwise a tricicoin
    // top-up is invisible here (only customer_cash is shown). Riders skip this.
    type WorkWallet = {
      balance: number;
      held_balance: number;
      is_active: boolean;
      is_frozen: boolean;
      frozen_reason: string | null;
    };
    let driverWallet: WorkWallet | null = null;
    if (user.role === 'driver') {
      const dwRes = await supabase
        .from('wallet_accounts')
        .select('balance, held_balance, is_active, is_frozen, frozen_reason')
        .eq('user_id', userId)
        .eq('account_type', 'tricicoin')
        .maybeSingle();
      driverWallet = (dwRes.data as WorkWallet | null) ?? null;
    }

    return {
      user,
      totalSpentCup,
      wallet: walletRes.data as {
        id: string;
        balance: number;
        held_balance: number;
        is_active: boolean;
      } | null,
      driverWallet,
      transfers: (transfersRes.data ?? []) as Array<{
        id: string;
        from_user_id: string;
        to_user_id: string;
        amount: number;
        note: string | null;
        created_at: string;
      }>,
      penalties: (penaltiesRes.data ?? []) as Array<{
        id: string;
        ride_id: string | null;
        amount: number;
        reason: string | null;
        created_at: string;
      }>,
    };
  },

  /**
   * Override a user's loyalty level. Only a super admin may (00629); the
   * function audits the old and the new level.
   */
  async updateUserLevel(
    userId: string,
    level: UserLevel,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase.rpc('admin_set_user_level', {
      p_user_id: userId,
      p_level: level,
    });
    if (error) throw adminRpcError(error, 'admin_set_user_level');
  },

  /**
   * Block or unblock an account (00629). Blocking bans the login and the
   * token refresh, closes every open session and takes a driver offline; a
   * reason is required. The function writes the admin_actions row.
   */
  async toggleUserActive(
    userId: string,
    isActive: boolean,
    reason?: string,
  ): Promise<{ isActive: boolean; sessionsClosed: number }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('admin_set_user_active', {
      p_user_id: userId,
      p_active: isActive,
      p_reason: reason?.trim() || null,
    });
    if (error) throw adminRpcError(error, 'admin_set_user_active');
    const res = (data ?? {}) as { is_active?: boolean; sessions_closed?: number };
    return { isActive: res.is_active ?? isActive, sessionsClosed: res.sessions_closed ?? 0 };
  },

  /**
   * Delete a *pending / empty* account so the person can register again.
   *
   * Backed by the `admin-delete-pending-account` Edge Function (service-role):
   * it re-checks a strict safety gate server-side and REFUSES if the account
   * has a non-zero wallet balance, any non-cancelled ride, or is staff/system.
   * `checkPendingAccountDeletable` is a DRY RUN (mutates nothing) used to gate
   * the UI and explain blockers; `deletePendingAccount` performs the deletion.
   */
  async checkPendingAccountDeletable(userId: string): Promise<PendingAccountDeletability> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.functions.invoke('admin-delete-pending-account', {
      body: { user_id: userId },
    });
    if (error) {
      const parsed = await readFunctionErrorBody(error);
      throw new Error(parsed?.error ?? error.message);
    }
    return data as PendingAccountDeletability;
  },

  async deletePendingAccount(userId: string, reason?: string): Promise<PendingAccountSummary> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.functions.invoke('admin-delete-pending-account', {
      body: { user_id: userId, confirm: true, reason },
    });
    if (error) {
      const parsed = await readFunctionErrorBody(error);
      // Surface the safety-gate refusal as a typed error carrying the blockers
      // so the UI can explain exactly why the account can't be deleted.
      if (parsed?.error === 'not_deletable') {
        const e = new Error('not_deletable') as Error & { blockers?: string[] };
        e.blockers = parsed.blockers ?? [];
        throw e;
      }
      throw new Error(parsed?.error ?? error.message);
    }
    const body = data as { success?: boolean; summary?: PendingAccountSummary; error?: string };
    if (body?.error) throw new Error(body.error);
    return body.summary as PendingAccountSummary;
  },

  // ==================== RIDE DETAIL ====================

  async getRideDetail(rideId: string) {
    const supabase = getSupabaseClient();

    const [rideRes, transitionsRes, pricingRes] = await Promise.all([
      readRideWithGuest((columns) => supabase
        .from('rides')
        .select<string, ProjectedRide>(columns)
        .eq('id', rideId)
        .single()),
      optionalRead(supabase
        .from('ride_transitions')
        .select('*')
        .eq('ride_id', rideId)
        .order('created_at', { ascending: true })),
      optionalRead(supabase
        .from('ride_pricing_snapshots')
        .select('*')
        .eq('ride_id', rideId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()),
    ]);

    if (rideRes.error) throw rideRes.error;
    const ride = rideRes.data as unknown as Ride;

    // Fetch driver info if assigned
    let driverInfo: { name: string; phone: string } | null = null;
    let driverUserId: string | null = null;
    if (ride.driver_id) {
      const { data: dp } = await supabase
        .from('driver_profiles')
        .select('user_id')
        .eq('id', ride.driver_id)
        .single();
      if (dp) {
        driverUserId = dp.user_id as string;
        const { data: usr } = await supabase
          .from('users')
          .select('full_name, phone')
          .eq('id', dp.user_id)
          .single();
        if (usr) driverInfo = { name: usr.full_name, phone: usr.phone };
      }
    }

    // Fetch customer info
    let customerInfo: { name: string; phone: string } | null = null;
    const { data: cust } = await supabase
      .from('users')
      .select('full_name, phone')
      .eq('id', ride.customer_id)
      .single();
    if (cust) customerInfo = { name: cust.full_name, phone: cust.phone };

    // Shipment details for a cargo ride. The admin is the ONLY party who can
    // unstick a delivery that cannot complete — tg_rides_require_delivery_proof
    // (00438) blocks completion until the recipient OTP is validated and the
    // delivery photo is uploaded, and is_admin() is the only bypass. Until now
    // this screen showed none of it, so the person holding the override had no
    // way to see what was missing.
    //
    // `delivery` stays null for passenger rides, and also when a cargo ride has
    // NO delivery_details row at all — that second case is the orphan the UI
    // needs to call out, so the caller distinguishes it via ride.ride_mode.
    let delivery: DeliveryDetails | null = null;
    if (ride.ride_mode === 'cargo') {
      const { data: dd } = await supabase
        .from('delivery_details')
        .select('*')
        .eq('ride_id', rideId)
        .maybeSingle();
      let row: unknown = dd;
      // An operator cannot read delivery_details (00668): it reads the same row without the
      // delivery code through ops_delivery_details, and the page shows "—" for the code.
      if (!row) {
        const { data: opsRow } = await supabase
          .from('ops_delivery_details')
          .select('*')
          .eq('ride_id', rideId)
          .maybeSingle();
        row = opsRow;
      }
      delivery = (row as DeliveryDetails) ?? null;
    }

    // The ride's chat. RLS on ride_messages (rm_select) has granted is_admin()
    // since the table was created, but nothing in the admin ever read it — so
    // investigating "he said / she said" in a dispute meant querying the
    // database by hand. The capability existed; the screen did not.
    //
    // Sender role is resolved here rather than in the UI: the page has the
    // driver's NAME but not their user_id, and sender_id is a users.id, so the
    // component could not tell who spoke without this.
    const { data: msgRows } = await supabase
      .from('ride_messages')
      .select('*')
      .eq('ride_id', rideId)
      .order('created_at', { ascending: true });

    const messages: AdminRideMessage[] = ((msgRows ?? []) as Record<string, unknown>[]).map((m) => ({
      id: m.id as string,
      body: m.body as string,
      created_at: m.created_at as string,
      // read_at only exists once migration 00516 lands; undefined before that,
      // and the UI simply omits the read indicator.
      read_at: (m.read_at as string | null | undefined) ?? null,
      senderRole:
        m.sender_id === ride.customer_id
          ? 'customer'
          : driverUserId && m.sender_id === driverUserId
            ? 'driver'
            : 'unknown',
    }));

    return {
      ride,
      mapPoints: { pickup: parsePostgisPoint(ride.pickup_location), dropoff: parsePostgisPoint(ride.dropoff_location) },
      transitionsUnavailable: !!transitionsRes.error,
      pricingUnavailable: !!pricingRes.error,
      transitions: (transitionsRes.data as RideTransition[]) ?? [],
      pricing: (pricingRes.data as RidePricingSnapshot | null) ?? null,
      driverInfo,
      customerInfo,
      delivery,
      messages,
    };
  },

  /**
   * Cancel any active ride from the admin panel (incl. in_progress).
   *
   * Uses the admin_cancel_ride RPC (00485): is_admin()-gated, supersedes
   * pending offers, audits into admin_actions, and deliberately does NOT
   * penalize either party's reputation nor move money. The passenger and
   * driver are notified automatically by the existing status-change triggers
   * (push + SMS). Throws with the RPC error code on failure:
   * 'forbidden' | 'ride_not_found' | 'ride_already_closed'.
   */
  async cancelRide(rideId: string, reason?: string): Promise<{ previousStatus: string }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('admin_cancel_ride', {
      p_ride_id: rideId,
      p_reason: reason ?? null,
    });
    if (error) throw error;
    const r = data as { success?: boolean; error?: string; previous_status?: string } | null;
    if (!r || r.error) throw new Error(r?.error ?? 'admin_cancel_failed');
    return { previousStatus: r.previous_status ?? '' };
  },

  // ==================== WALLET RECHARGES ====================

  async getPendingRecharges(
    page = 0,
    pageSize = 20,
  ): Promise<(WalletRechargeRequest & { user_name: string })[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    // wallet_recharge_requests has TWO FKs to users (user_id +
    // processed_by) so the implicit `users!inner(...)` returns
    // PostgREST 300 ("Multiple Choices") and the admin Billeteras →
    // Recargas pendientes tab shows "No pudimos cargar los datos".
    // Naming the FK explicitly picks the requester (user_id).
    const { data, error } = await supabase
      .from('wallet_recharge_requests')
      .select('*, users!wallet_recharge_requests_user_id_fkey!inner(full_name)')
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;

    return (data ?? []).map(rechargeRow);
  },

  async processRecharge(
    rechargeId: string,
    adminId: string,
    approved: boolean,
    reason?: string,
  ): Promise<void> {
    const supabase = getSupabaseClient();

    if (approved) {
      // BUG-116 fix: single atomic RPC instead of the previous 5-call
      // client-side flow that could leave the ledger credited while
      // the wallet balance stayed un-updated on partial failure.
      // `approve_wallet_recharge` is idempotent via
      // ledger_transactions.idempotency_key so retries are safe.
      const { data: txnId, error: rpcErr } = await supabase.rpc('approve_wallet_recharge', {
        p_request_id: rechargeId,
        p_admin_id: adminId,
      });
      if (rpcErr) throw rpcErr;

      // Fire-and-forget business email notification
      if (txnId) {
        void this.notifyBusinessMovement(txnId as string, 'recharge_approved')
          .catch(() => { /* silent */ });
      }
    } else {
      // Reject. RLS (00627) lets an admin move only a PENDING request to
      // rejected under their own id; anything else touches 0 rows, which
      // PostgREST reports as success, so check the rows.
      const { data: rejected, error: rejErr } = await supabase
        .from('wallet_recharge_requests')
        .update({
          status: 'rejected',
          processed_by: adminId,
          processed_at: new Date().toISOString(),
          rejection_reason: reason ?? null,
        })
        .eq('id', rechargeId)
        .eq('status', 'pending')
        .select('id');
      if (rejErr) throw rejErr;
      if (!rejected || rejected.length === 0) {
        throw new Error('No se rechazó: la solicitud ya no está pendiente.');
      }
    }

    await supabase.from('admin_actions').insert({
      admin_id: adminId,
      action: approved ? 'approve_recharge' : 'reject_recharge',
      target_type: 'wallet_recharge_request',
      target_id: rechargeId,
      reason: reason ?? null,
    });
  },

  // ==================== PLATFORM CONFIG ====================

  /**
   * Get all platform config key/value pairs.
   */
  async getPlatformConfig(): Promise<Array<{ key: string; value: string }>> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('platform_config')
      .select('key, value')
      .order('key');
    if (error) throw error;
    return (data ?? []) as Array<{ key: string; value: string }>;
  },

  /**
   * Update a scalar or finite numeric list (upsert). Other JSON is edited in the database.
   */
  async updatePlatformConfig(key: string, value: string | number | boolean | number[]): Promise<void> {
    const numericList = Array.isArray(value)
      && Array.from(value).every((item) => typeof item === 'number' && Number.isFinite(item));
    // JSON has no NaN or Infinity: supabase-js would send them as null.
    const finiteNumber = typeof value === 'number' && Number.isFinite(value);
    if (typeof value !== 'string' && !finiteNumber && typeof value !== 'boolean' && !numericList) {
      throw new TypeError('Platform config values must be text, a finite number, a boolean or a finite numeric list');
    }
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('platform_config')
      .upsert({ key, value }, { onConflict: 'key' });
    if (error) throw error;
  },

  // ==================== USER ROLE PROMOTION ====================

  /**
   * ADM-001: promote a user to a new role (admin → super_admin, or
   * customer → admin, etc). The only legitimate path for role
   * changes: requires super_admin caller, requires a reason (min
   * 10 chars), and logs to admin_actions for audit.
   *
   * Direct UPDATE of users.role is blocked by
   * tg_users_protect_admin_fields (mig 00291) for non-super-admins.
   *
   * @throws Error('forbidden: only super_admin ...') if caller is not super_admin
   * @throws Error('reason required (min 10 chars) ...') if reason too short
   * @throws Error('target user not found ...') if p_target_user_id invalid
   */
  async promoteUserRole(
    targetUserId: string,
    newRole: 'customer' | 'driver' | 'admin' | 'super_admin',
    reason: string,
  ): Promise<{
    success: boolean;
    target_user_id: string;
    old_role: string;
    new_role: string;
    no_change?: boolean;
    reason?: string;
  }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('promote_user_role', {
      p_target_user_id: targetUserId,
      p_new_role: newRole,
      p_reason: reason,
    });
    if (error) throw error;
    return data as Awaited<ReturnType<typeof this.promoteUserRole>>;
  },

  // ==================== EXCHANGE RATE ====================

  /**
   * Get current exchange rate with metadata.
   */
  async getExchangeRate(): Promise<ExchangeRate> {
    return exchangeRateService.getCurrentRate();
  },

  /**
   * Get exchange rate history.
   */
  async getExchangeRateHistory(limit = 50): Promise<ExchangeRate[]> {
    return exchangeRateService.getRateHistory(limit);
  },

  /**
   * Set a manual exchange rate (admin override).
   */
  async setManualExchangeRate(usdCupRate: number): Promise<void> {
    return exchangeRateService.setManualRate(usdCupRate);
  },

  // ==================== DRIVER SCORE ====================

  /**
   * Manually adjust a driver's match score (admin action).
   */
  async adjustDriverScore(
    driverId: string,
    delta: number,
    reason?: string,
  ): Promise<number> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('update_driver_score', {
      p_driver_id: driverId,
      p_event_type: 'admin_adjustment',
      p_details: { delta, reason: reason ?? 'Admin adjustment' },
    });
    if (error) throw error;
    return typeof data === 'number' ? data : 50.0;
  },

  // ==================== PAYMENT INTENTS ====================

  /**
   * Get payment intents (admin view).
   */
  async getPaymentIntents(
    page = 0,
    pageSize = 20,
    statusFilter?: string,
  ): Promise<(PaymentIntent & { user_name: string })[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    let query = supabase
      .from('payment_intents')
      .select('*, users!inner(full_name)')
      .order('created_at', { ascending: false })
      .range(from, to);

    if (statusFilter) {
      query = query.eq('status', statusFilter);
    }

    const { data, error } = await query;
    if (error) throw error;

    return (data ?? []).map((row: Record<string, unknown>) => ({
      ...(row as unknown as PaymentIntent),
      user_name: (row.users as { full_name: string } | null)?.full_name ?? 'Unknown',
    }));
  },

  // ==================== DOCUMENT VERIFICATION ====================

  /**
   * Verify or reject an individual driver document.
   *
   * Rejection composition: the UI picks one or more chip codes from `DOC_REJECTION_PRESETS`
   * (multi-select) plus an optional free-text note. We compose them into a single human-readable
   * sentence (see buildRejectionMessage) so the driver screen at
   * apps/driver/app/profile/documents.tsx renders it as is.
   *
   * ops_review_driver_document (00672) stores the verdict, logs it, pushes to the driver (unless
   * they turned approval notices off) and, on rejection, has notify-document-rejection send the
   * e-mail. Admins and operators share it.
   */
  async verifyDocument(
    documentId: string,
    isVerified: boolean,
    notes?: string,
    reasonCodes?: string[],
  ): Promise<void> {
    // Rejection requires SOMETHING — a chip code, a free-text note, or both. The UI forces ≥1
    // chip, but a direct caller could leave both empty and write `rejection_reason=NULL`, which
    // the driver's badge reads as "pending" (`!is_verified && !!rejection_reason`).
    const trimmedNotes = notes?.trim();
    const codes = reasonCodes?.filter((c) => c && c.length > 0) ?? [];
    if (!isVerified && codes.length === 0 && !trimmedNotes) {
      throw new Error('Rejection reason is required');
    }
    const composedNote = isVerified
      ? trimmedNotes ?? null
      : buildRejectionMessage(codes, trimmedNotes);

    await onboardingService.reviewDocument(documentId, isVerified, {
      message: composedNote,
      reasonCodes: codes,
      note: trimmedNotes ?? null,
    });
  },

  /**
   * Get selfie check history for a driver (admin view).
   */
  async getDriverSelfieChecks(
    driverId: string,
    limit = 20,
  ): Promise<SelfieCheck[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('selfie_checks')
      .select('*')
      .eq('driver_id', driverId)
      .order('requested_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return data as SelfieCheck[];
  },

  // ==================== Analytics ====================

  /**
   * Get rides grouped by day for trend chart.
   */
  /**
   * 00339 (PR-MAP-1): returns all drivers online + approved with a
   * current location, plus their active ride if any. Used by
   * /admin/fleet map to render the live fleet overview. The RPC
   * gates internally for admin/super_admin role.
   */
  async getOnlineFleet(): Promise<OnlineFleetDriver[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('admin_get_online_fleet');
    if (error) throw error;
    const fleet = (data ?? []) as OnlineFleetDriver[];

    // Enrich with vehicle type + plate for the live-map vehicle markers.
    // The RPC does not return vehicle info; admin RLS can read `vehicles`
    // directly (same embed the drivers list uses). Cached per driver_id
    // because fetchFleet re-runs on every realtime driver_profiles UPDATE
    // (~1/s during active trips); an entry lasts a minute, so a driver who
    // chose another vehicle (00745) shows it within a minute.
    // Non-fatal: on any failure the map falls back to plain dot markers.
    const now = Date.now();
    const missing = fleet
      .map((d) => d.driver_id)
      .filter((id) => {
        const hit = onlineFleetVehicleCache.get(id);
        return !hit || now - hit.at >= ONLINE_FLEET_VEHICLE_TTL_MS;
      });
    if (missing.length > 0) {
      try {
        const { data: vehicles, error } = await supabase
          .from('vehicles')
          .select('driver_id, type, plate_number')
          .in('driver_id', missing)
          .eq('is_active', true);
        const found = new Map<string, { type: OnlineFleetDriver['vehicle_type']; plate: string | null }>();
        for (const v of (vehicles ?? []) as {
          driver_id: string;
          type: OnlineFleetDriver['vehicle_type'];
          plate_number: string;
        }[]) {
          found.set(v.driver_id, { type: v.type ?? null, plate: v.plate_number ?? null });
        }
        // Drivers with no active vehicle row are cached as a miss, so they are not
        // read on every poll. A failed read keeps what was there (an older vehicle,
        // or a miss) and is tried again a minute later, not on every refetch.
        for (const id of missing) {
          const previous = onlineFleetVehicleCache.get(id);
          const next = error
            ? { type: previous?.type ?? null, plate: previous?.plate ?? null }
            : (found.get(id) ?? { type: null, plate: null });
          onlineFleetVehicleCache.set(id, { ...next, at: now });
        }
      } catch {
        // Enrichment is cosmetic — never break the fleet layer over it.
      }
    }
    const cargoOnly = await rideAssistService.getCargoOnlyFlags(fleet.map((d) => d.driver_id));
    return fleet.map((d) => {
      const v = onlineFleetVehicleCache.get(d.driver_id);
      const row = { ...d, cargo_only: cargoOnly[d.driver_id] };
      return v ? { ...row, vehicle_type: v.type, vehicle_plate: v.plate } : row;
    });
  },

  async getRidesByDay(daysBack = 30) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_rides_by_day', { p_days_back: daysBack });
    if (error) throw error;
    return (data ?? []) as { day: string; total: number; completed: number; canceled: number; revenue: number }[];
  },

  /**
   * Get rides grouped by service type.
   */
  async getRidesByServiceType(daysBack = 30) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_rides_by_service_type', { p_days_back: daysBack });
    if (error) throw error;
    return (data ?? []) as { service_type: string; count: number; revenue: number }[];
  },

  /**
   * Get rides grouped by payment method.
   */
  async getRidesByPaymentMethod(daysBack = 30) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_rides_by_payment_method', { p_days_back: daysBack });
    if (error) throw error;
    return (data ?? []) as { payment_method: string; count: number; revenue: number }[];
  },

  /**
   * Get average rides per hour for peak hours analysis.
   */
  async getPeakHours(daysBack = 30) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_peak_hours', { p_days_back: daysBack });
    if (error) throw error;
    return (data ?? []) as { hour: number; avg_rides: number }[];
  },

  /**
   * Get top drivers by completed rides.
   */
  async getTopDrivers(limit = 10) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_top_drivers', { p_limit: limit });
    if (error) throw error;
    return (data ?? []) as { driver_id: string; driver_name: string; rides_count: number; rating: number; revenue: number }[];
  },

  /**
   * Get driver utilization snapshot.
   */
  async getDriverUtilization(signal?: AbortSignal) {
    const supabase = getSupabaseClient();
    let query = supabase.rpc('get_driver_utilization');
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    const count = (key: string): number => {
      const value: unknown = row?.[key];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw new Error(`Driver utilization unavailable: ${key}`);
      }
      return value;
    };
    return { online: count('online'), busy: count('busy'), idle: count('idle'), offline: count('offline') };
  },

  // ==================== WALLET OPS (admin adjustments) ====================

  /**
   * Credit or debit a user's wallet manually.
   * Calls admin_adjust_wallet_keyed (00864), which runs admin_adjust_wallet once per request id.
   *
   * @param targetUserId — user whose wallet is adjusted
   * @param accountType — any value of the wallet_account_type Postgres
   *   enum: 'customer_cash', 'driver_cash', 'driver_hold', 'driver_quota',
   *   'platform_revenue', 'platform_promotions', 'corporate_cash',
   *   'tricicoin'. The RPC validates the value server-side.
   * @param amountCup — positive = credit, negative = debit
   * @param reason — required, ≥3 chars
   * @param requestId — the id of this attempt (newRequestId): the same one when it is sent again
   * @returns `repeated` when that id had already been done: nothing moved now, and this is what it did then
   */
  async adjustWallet(
    targetUserId: string,
    accountType:
      | 'customer_cash'
      | 'driver_cash'
      | 'driver_hold'
      | 'driver_quota'
      | 'platform_revenue'
      | 'platform_promotions'
      | 'corporate_cash'
      | 'tricicoin',
    amountCup: number,
    reason: string,
    requestId: string,
  ): Promise<WalletAdjustment> {
    const done = await moveMoney<WalletAdjustment>(
      'admin_adjust_wallet',
      { p_target_user_id: targetUserId, p_account_type: accountType, p_amount_cup: amountCup, p_reason: reason },
      requestId,
    );

    // Fire-and-forget business email notification. After a repeat too: the first answer may have been lost, and
    // its notification with it. The function sends each movement once.
    void this.notifyBusinessMovement(done.transaction_id, 'admin_adjustment').catch(() => { /* silent — non-critical */ });

    return done;
  },

  // ==================== GIFTS ("Regalo") ====================

  /**
   * Send a promotional gift credit to a user (admin_send_gift, 00345; once per request id with
   * admin_send_gift_keyed, 00864).
   * One-sided credit (mirrors admin_adjust_wallet) recorded as a gift
   * with an admin_actions audit row.
   * @param requestId — the id of this attempt, as in adjustWallet
   * @returns the wallet_transfers id, and `repeated` as in adjustWallet
   */
  async sendGift(toUserId: string, amount: number, note: string, requestId: string): Promise<{ transfer_id: string; repeated?: boolean }> {
    const done = await moveMoney<{ transfer_id: string; repeated?: boolean } | string>(
      'admin_send_gift',
      { p_to_user_id: toUserId, p_amount: amount, p_note: note },
      requestId,
    );
    // The function from before 00864 answers with the id alone.
    return typeof done === 'string' ? { transfer_id: done } : done;
  },

  /**
   * Reverse a user-to-user gift via a compensating ledger transaction
   * (00345 admin_reverse_gift). The ledger is immutable, so this posts
   * a new offsetting transaction and marks the original reversed.
   * @returns the reversal's wallet_transfers id
   */
  async reverseGift(transferId: string): Promise<string> {
    const supabase = getSupabaseClient();
    const { data: { user: admin } } = await supabase.auth.getUser();
    if (!admin) throw new Error('Admin not authenticated');

    const { data, error } = await supabase.rpc('admin_reverse_gift', {
      p_transfer_id: transferId,
      p_admin_user_id: admin.id,
    });
    if (error) throw error;
    return data as string;
  },

  /**
   * List gifts for the admin audit view (newest first). Admin RLS on
   * wallet_transfers grants full read access (00009).
   */
  async listGifts(
    limit = 100,
    offset = 0,
    filter: 'all' | 'gift' | 'reversed' = 'all',
  ): Promise<WalletTransfer[]> {
    const query = giftsQuery(filter)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as unknown as WalletTransfer[];
  },

  /**
   * Global gift KPIs for the admin Regalos panel (00346 get_gift_stats).
   */
  async getGiftStats(signal?: AbortSignal): Promise<{
    total_gifts: number;
    reversed: number;
    volume_cup: number;
    gifts_7d: number;
    distinct_senders: number;
  }> {
    const supabase = getSupabaseClient();
    const query = supabase.rpc('get_gift_stats');
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    if (signal && ['total_gifts', 'reversed', 'volume_cup', 'gifts_7d'].some(key =>
      r[key] == null || !Number.isFinite(Number(r[key])))) throw new Error('Missing gift stats');
    return {
      total_gifts: Number(r.total_gifts ?? 0),
      reversed: Number(r.reversed ?? 0),
      volume_cup: Number(r.volume_cup ?? 0),
      gifts_7d: Number(r.gifts_7d ?? 0),
      distinct_senders: Number(r.distinct_senders ?? 0),
    };
  },

  /**
   * Freeze a user's wallet (blocks send_gift + other debits). Admin id
   * resolved from the session (mirrors adjustWallet). Delegates to the
   * existing freeze_wallet RPC (00013).
   */
  async freezeWallet(userId: string, reason: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data: { user: admin } } = await supabase.auth.getUser();
    if (!admin) throw new Error('Admin not authenticated');
    const { error } = await supabase.rpc('freeze_wallet', {
      p_user_id: userId,
      p_reason: reason,
      p_admin_id: admin.id,
    });
    if (error) throw error;
  },

  /** Which of these people have a frozen wallet (freeze_wallet freezes every account of a person). */
  async getFrozenWalletUserIds(userIds: string[]): Promise<string[]> {
    if (userIds.length === 0) return [];
    const { data, error } = await getSupabaseClient()
      .from('wallet_accounts')
      .select('user_id')
      .in('user_id', userIds)
      .eq('is_frozen', true);
    if (error) throw error;
    return [...new Set((data ?? []).map((r: { user_id: string }) => r.user_id))];
  },

  /**
   * Unfreeze a user's wallet. Delegates to unfreeze_wallet (00013/00211).
   */
  async unfreezeWallet(userId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data: { user: admin } } = await supabase.auth.getUser();
    if (!admin) throw new Error('Admin not authenticated');
    const { error } = await supabase.rpc('unfreeze_wallet', {
      p_user_id: userId,
      p_admin_id: admin.id,
    });
    if (error) throw error;
  },

  /**
   * Refund the commission charged on a specific ride (admin_refund_ride_commission_keyed, 00864).
   * Credits the driver's wallet with the commission amount.
   * @param requestId — the id of this attempt, as in adjustWallet
   */
  async refundRideCommission(rideId: string, reason: string, requestId: string): Promise<void> {
    await moveMoney('admin_refund_ride_commission', { p_ride_id: rideId, p_reason: reason }, requestId);
  },

  /**
   * Fire-and-forget business email notification for significant wallet movements.
   * Hits the notify-business-movement edge function. Fails silently.
   */
  async notifyBusinessMovement(
    transactionId: string,
    eventType: 'admin_adjustment' | 'recharge_approved',
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { data: { session } } = await supabase.auth.getSession();

    const supabaseUrl = (supabase as unknown as { supabaseUrl: string }).supabaseUrl
      ?? process.env.NEXT_PUBLIC_SUPABASE_URL
      ?? process.env.EXPO_PUBLIC_SUPABASE_URL
      ?? '';

    await fetch(`${supabaseUrl}/functions/v1/notify-business-movement`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session?.access_token ?? ''}`,
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
          ?? process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
          ?? '',
      },
      body: JSON.stringify({ transaction_id: transactionId, event_type: eventType }),
    });
  },

  /**
   * Wallet v2 phase 2 part B: trigger the one-time "+5% bonus" push
   * notification for every user that received a migration bonus
   * (customer_cash + tricicoin + corporate_cash). Routed through
   * admin_send_wallet_v2_bonus_push() which is admin-gated and
   * uses get_service_role_key() server-side to call send-push.
   *
   * Idempotency is the admin's responsibility — calling this twice
   * sends two pushes per user. Confirm target count first via
   * `getMigrationBonusTargetCount()`.
   */
  async sendWalletV2BonusPush(): Promise<{ ok: boolean; pushes_dispatched: number; note: string }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('admin_send_wallet_v2_bonus_push');
    if (error) throw error;
    return data as { ok: boolean; pushes_dispatched: number; note: string };
  },

  /** Wallet v2 phase 2 part B: dry count for the bonus push button. */
  async getMigrationBonusTargetCount(): Promise<number> {
    const supabase = getSupabaseClient();
    const { count, error } = await supabase
      .from('wallet_accounts')
      .select('user_id', { count: 'exact', head: true })
      .gt('migration_bonus_pct', 0)
      .not('balance_usd_cents', 'is', null)
      .not('user_id', 'is', null);
    if (error) throw error;
    return count ?? 0;
  },

  /**
   * Wallet v2 PR 9: list wallet recharge receipts for the admin
   * "Comprobantes emitidos" tab. RLS on wallet_receipts already
   * grants admins full read access via the
   * `wallet_receipts_admin_all` policy from migration 00235.
   *
   * Joined with the user's email/full_name for display.
   */
  async getRecentReceipts(page = 0, pageSize = 50, search?: string) {
    const from = page * pageSize;
    const { data, error } = await receiptsQuery({ search }, 'rows')
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    return (data ?? []) as unknown as ReceiptRow[];
  },

  /**
   * Wallet v2 PR 9: mint a signed URL for the receipts bucket so
   * admins can download PDFs from the admin tab. Storage RLS allows
   * admins via the `receipts_admin_read` policy.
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

  // Note (Wallet v2 PR 9 scope): regenerate-PDF action intentionally
  // omitted from this PR. The generate-recharge-receipt EF requires a
  // service_role apikey, which the admin browser can't expose. A
  // future PR will add an admin-gated RPC that pg_net.http_posts to
  // the EF using get_service_role_key() server-side. For now the
  // admin tab is read-only + download-existing-PDFs.

  // ── Competitor price observatory (migrations 00587-00589) ──────────────────
  /**
   * Latest quote per (route, competitor, category) with the delta vs TriciGo's
   * own price for the same route in the same cycle. Admin-gated in the RPC.
   */
  async getCompetitorSummary(): Promise<Array<{
    route_id: string;
    route_label: string;
    province: string;
    competitor: string;
    competitor_category: string;
    tricigo_service_type: string;
    competitor_price_cup: number | null;
    tricigo_price_cup: number;
    delta_cup: number | null;
    cheaper_side: string;
    captured_at: string;
  }>> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_competitor_summary');
    if (error) throw error;
    return (data ?? []) as Array<{
      route_id: string; route_label: string; province: string;
      competitor: string; competitor_category: string; tricigo_service_type: string;
      competitor_price_cup: number | null; tricigo_price_cup: number;
      delta_cup: number | null; cheaper_side: string; captured_at: string;
    }>;
  },

  /** Time series (both competitors + our price) for one route, N days back. */
  async getCompetitorPriceSeries(routeId: string, daysBack = 30): Promise<Array<{
    captured_at: string;
    competitor: string;
    competitor_category: string;
    competitor_price_cup: number | null;
    tricigo_price_cup: number;
  }>> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_competitor_price_series', {
      p_route_id: routeId,
      p_days_back: daysBack,
    });
    if (error) throw error;
    return (data ?? []) as Array<{
      captured_at: string; competitor: string; competitor_category: string;
      competitor_price_cup: number | null; tricigo_price_cup: number;
    }>;
  },
};
