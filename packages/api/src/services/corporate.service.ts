// ============================================================
// TriciGo — Corporate Account Service
// Manages business accounts, employees, policy validation,
// and corporate ride billing.
// ============================================================

import type {
  CorporateAccount,
  CorporateEmployee,
  CorporateEmployeeRole,
  CorporateEmployeeWithUser,
  CorporateRide,
  CorporateBillingSummary,
  EmployeeReport,
  ServiceTypeSlug,
} from '@tricigo/types';
import type { CompanyOpenRides } from '@tricigo/utils';
import {
  CORPORATE_REQUEST_COMMENT_MAX,
  corporateAllowsRide,
  corporateRequestCommentTooLong,
  corporateRideKind,
  cubaTimeZone,
  havanaLocalToUtcIso,
  logger,
} from '@tricigo/utils';
import { exactHead, exactTotal, readPage, type PanelPageOptions, type PanelPageResult } from '../pagination';
import { getSupabaseClient } from '../client';
import { fleetService } from './fleet.service';
import { readCorporateBalance } from './_corporate-balance';
import { corporateServerRejection } from './_corporate-rides';
import { callOpsRpc } from './_ops-rpc';
import { postgrestQuote } from './_search';
import { AppError, ValidationError } from '../errors';
import { isCorporateRequestId } from './corporate-request-key';

/**
 * How a company says it would like to pay in its request form. Only stored
 * in the request notes; no company ride is paid by card (it always bills the
 * company's corporate_cash wallet, 00625), so there is no 'card' (TG-134).
 */
export type CorporatePreferredPayment = 'cash' | 'tricicoin' | 'mixed';

type DirectoryAccount = Pick<CorporateAccount,
  'id' | 'name' | 'is_fleet_owner' | 'contact_phone' | 'contact_email' | 'status' |
  'current_month_spent' | 'monthly_budget_trc' | 'created_at'>;

const PREFERRED_PAYMENTS: readonly CorporatePreferredPayment[] = ['cash', 'tricicoin', 'mixed'];

/** The stored choice, or null for anything else (an installed build still sends 'card'). */
function preferredPaymentOrNull(value: unknown): CorporatePreferredPayment | null {
  return PREFERRED_PAYMENTS.includes(value as CorporatePreferredPayment)
    ? (value as CorporatePreferredPayment)
    : null;
}

// PostgREST's signal that the database does not have the RPC. A generic
// Postgres "function ... does not exist" (42883) is deliberately not matched:
// it can come from inside the RPC body, and must surface.
/**
 * The draft of a company request belongs to the user who started it: the
 * session changed (another account, or none) before it was sent.
 */
export const CORPORATE_REQUEST_SESSION_CHANGED = 'CORPORATE_REQUEST_SESSION_CHANGED';

function sessionChangedError(): AppError {
  return new AppError(
    'Tu sesión cambió mientras llenabas la solicitud. No enviamos nada.',
    CORPORATE_REQUEST_SESSION_CHANGED,
    409,
  );
}

/**
 * The request id was already used with other fields (00793). The form looks
 * the id up and shows the request it already received; it never picks a new
 * id on its own.
 */
export const CORPORATE_REQUEST_KEY_CONFLICT = 'CORPORATE_REQUEST_KEY_CONFLICT';

/** Only for the administrative review of a pending application. */
interface CorporateRequestDetails {
  contact_name: string | null;
  sector: 'tourism' | 'gastronomy' | 'health' | 'education' | 'tech' | 'logistics' | 'other' | null;
  employees_count_range: '1-10' | '11-50' | '51-200' | '200+' | null;
  estimated_rides_per_month: number | null;
  preferred_payment: CorporatePreferredPayment | null;
  requires_invoice: boolean | null;
  comments: string | null;
}

/**
 * A pending request. `erased_on_decision` comes from 00812: without it the server still keeps the
 * data, and the panel must not say otherwise. A request sent before 00796 has no form.
 */
export type CorporateRequestPending =
  | (CorporateRequestDetails & { erased_on_decision?: true })
  | { erased_on_decision: true };

/** What is left of a request once it is approved or rejected: 00812 erases the rest. */
export interface CorporateRequestDecision {
  resolution: 'approved' | 'rejected';
  resolved_at: string;
  /** null when it was decided outside the panel, or the account of who did is gone. */
  resolved_by_name: string | null;
  /** The phone and the email of the account went too (a rejected company). */
  contact_erased: boolean;
}

/**
 * Deciding erases what the company sent (00812) and cannot be undone, so it only counts on a request
 * that is still pending. The button of a tab left open also rejected a company already approved, or
 * approved one that was rejected and has no contact any more.
 */
function requestAlreadyDecided(): AppError {
  return new AppError('La cuenta cambió mientras la revisabas. Recarga la página y vuelve a intentarlo.', 'account_changed', 409);
}

/** The update answered without the row: RLS does not let this account write it any more, or it is gone. */
function assertWritten(rows: unknown[] | null): void {
  if (!rows?.length) throw new AppError('The update wrote no row', 'NOTHING_WRITTEN', 400);
}

const DECIDE_UNAVAILABLE = 'CORPORATE_DECISION_UNAVAILABLE';

/**
 * Decides a request and logs who did, in one transaction: an answer that is lost leaves both or
 * neither, and the same person who repeats the decision gets the same answer. False, with nothing
 * written, while the database does not have the function (00812).
 */
async function decideRequest(accountId: string, decision: 'approved' | 'rejected', reason: string | null): Promise<boolean> {
  try {
    await callOpsRpc('admin_decide_corporate_request',
      { p_account_id: accountId, p_decision: decision, p_reason: reason }, DECIDE_UNAVAILABLE);
    return true;
  } catch (err) {
    if (err instanceof AppError && err.code === DECIDE_UNAVAILABLE) return false;
    throw corporateServerRejection(err as Error) ?? err;
  }
}

/** What get_corporate_client_request_receipt (00793) answers for an id. */
export interface CorporateRequestReceipt {
  account_id: string;
  status: string;
  /** The company name the server has (null from a server that does not send it). */
  name: string | null;
}

/**
 * The person's rides are not the ones the question showed: a driver took one,
 * or left one, or they asked for another. Nobody was removed; `details` has
 * the numbers of now (00855).
 */
export const CORPORATE_RIDES_CHANGED = 'CORPORATE_RIDES_CHANGED';

/** The two numbers of corporate_open_rides. Anything else is an answer nobody can show. */
function openRides(data: unknown): CompanyOpenRides {
  const { to_cancel, to_pay } = (data ?? {}) as Partial<CompanyOpenRides>;
  if (!Number.isInteger(to_cancel) || !Number.isInteger(to_pay)) {
    throw new AppError('No pudimos leer sus viajes. Inténtalo de nuevo.', 'CORPORATE_OPEN_RIDES_UNREADABLE', 400);
  }
  return { to_cancel: to_cancel!, to_pay: to_pay! };
}

function notRemoved(): AppError {
  return new AppError(
    'No se pudo quitar a esta persona: ya no está en la empresa o ya no la administras.',
    'CORPORATE_EMPLOYEE_NOT_REMOVED',
    400,
  );
}

/** Rows asked for at once: the server gives 1,000 at most and does not say when it cut the answer. */
const ROWS_PAGE = 1000;

function isMissingFunctionError(error: { code?: string; message?: string }): boolean {
  return error.code === 'PGRST202' || /could not find the function/i.test(error.message ?? '');
}

/**
 * Every employee row of the company, active and former, newest first, with
 * each user's name and phone, through get_corporate_employees (00624): users
 * is own-or-admin, so a direct users(...) embed hides everyone else's name
 * from a company admin. Read in parts until they are all here: with more than
 * 1,000, the oldest ones had no name in the invoice. Returns null when the
 * function is not there yet or the caller is not an admin of the company;
 * callers then read what RLS lets them see.
 */
async function listCompanyEmployees(accountId: string): Promise<CorporateEmployeeWithUser[] | null> {
  const listed: EmployeeRow[] = [];
  for (let last: EmployeeRow | undefined; ;) {
    let query = getSupabaseClient().rpc('get_corporate_employees', { p_account_id: accountId }, { count: 'exact' });
    if (last) {
      const at = postgrestQuote(last.created_at);
      query = query.or(`created_at.lt.${at},and(created_at.eq.${at},id.gt.${postgrestQuote(last.id)})`);
    }
    // The order of the function: after the last one, not from a position.
    const { data, count, error } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .limit(ROWS_PAGE);
    if (error) {
      // Only before the first part: later it is another session, and what was read is not the whole list.
      if (!last && (isMissingFunctionError(error) || error.code === '42501')) return null;
      throw error;
    }
    const part = (data ?? []) as EmployeeRow[];
    listed.push(...part);
    // Those left from here, this part included.
    if (Number.isInteger(count) ? part.length >= count! : part.length < ROWS_PAGE) break;
    // Without a name, a ride would say "Sin nombre" of somebody who has one.
    if (part.length === 0) throw new AppError('No pudimos leer a todos los empleados. Inténtalo de nuevo.', 'CORPORATE_EMPLOYEES_INCOMPLETE', 400);
    last = part.at(-1);
  }
  return listed.map(withUser);
}

/**
 * The person of an employee row. added_by points to users too, and PostgREST
 * refuses an embed that does not say which of the two it is (PGRST201).
 */
const ITS_USER = 'users!corporate_employees_user_id_fkey(full_name, phone)';

/** A row of get_corporate_employees. */
type EmployeeRow = CorporateEmployee & { full_name: string | null; phone: string | null };

const withUser = ({ full_name, phone, ...employee }: EmployeeRow): CorporateEmployeeWithUser => ({
  ...employee,
  users: { full_name: full_name ?? '', phone: phone ?? '' },
});

/**
 * Who is in the company now, for a query that says which part it wants (TG-444).
 * The server filters, orders and cuts: listCompanyEmployees brings everybody,
 * former staff too.
 */
const currentEmployees = (accountId: string, count?: 'exact') =>
  getSupabaseClient().rpc('get_corporate_employees', { p_account_id: accountId }, { count }).eq('is_active', true);

/**
 * Who is behind each ride of a company, former employees included: they may
 * have rides. The report and the invoice share it (TG-17): the invoice read
 * users(...) itself, which RLS limits to one's own row, so its PDF said
 * "Sin nombre" for everybody but the admin who made it.
 */
export async function readEmployeeNames(accountId: string): Promise<Map<string, { name: string; phone: string }>> {
  let employees: Array<{ user_id: string; users: { full_name: string; phone: string } | null }> | null =
    await listCompanyEmployees(accountId);
  if (!employees) {
    const { data, error } = await getSupabaseClient()
      .from('corporate_employees')
      .select(`user_id, ${ITS_USER}`)
      .eq('corporate_account_id', accountId);
    if (error) throw error;
    employees = (data ?? []) as unknown as Array<{ user_id: string; users: { full_name: string; phone: string } | null }>;
  }
  return new Map(employees.map((e) => [e.user_id, { name: e.users?.full_name || NO_NAME, phone: e.users?.phone || '' }]));
}

/** What the report and the invoice call someone whose name nobody has. */
export const NO_NAME = 'Sin nombre';

/**
 * A month in Cuba, from its first instant to the first one of the next month,
 * which is not in it: from another country the browser's month starts at
 * another hour. The server keeps microseconds, so "until the last millisecond"
 * left out a ride of the last one, in this month and in the next.
 */
export function cubaMonthRange(year: number, month: number): { start: string; next: string } {
  const first = (y: number, m: number) => havanaLocalToUtcIso(`${y}-${String(m).padStart(2, '0')}-01T00:00`);
  return { start: first(year, month), next: month === 12 ? first(year + 1, 1) : first(year, month + 1) };
}

/** The month it is now in Cuba. */
function cubaMonthNow(): [year: number, month: number] {
  const now = new Date();
  const [year, month] = now.toLocaleDateString('en-CA', { timeZone: cubaTimeZone(now) }).split('-').map(Number);
  return [year!, month!];
}

/** One ride charged to a company. */
type MonthRide = Pick<CorporateRide, 'id' | 'ride_id' | 'employee_user_id' | 'fare_trc' | 'created_at'>;

/**
 * Every ride of a company in a month of Cuba, oldest first: what its report and
 * its invoice add up. Read in parts until they are as many as the server counts.
 * If they cannot be, it throws: a total made from the part that arrived would
 * look like a real, smaller one.
 */
export async function readMonthRides(accountId: string, year: number, month: number): Promise<MonthRide[]> {
  const { start, next } = cubaMonthRange(year, month);
  const rides = new Map<string, MonthRide>();
  /** Those of the month when it started. Without the session of before, the next part is empty and says 0. */
  let expected = 0;
  for (let last: MonthRide | undefined; ;) {
    let query = getSupabaseClient()
      .from('corporate_rides')
      .select('id, ride_id, employee_user_id, fare_trc, created_at', { count: 'exact' })
      .eq('corporate_account_id', accountId)
      .gte('created_at', start)
      .lt('created_at', next);
    // After the last one, not from a position: a ride charged meanwhile moves the positions.
    if (last) {
      const at = postgrestQuote(last.created_at);
      query = query.or(`created_at.gt.${at},and(created_at.eq.${at},id.gt.${postgrestQuote(last.id)})`);
    }
    const { data, count, error } = await query
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(ROWS_PAGE);
    if (error) throw error;
    const part = (data ?? []) as MonthRide[];
    // Those left from here, this part included. -1: the server did not count them (null, or NaN for "0-9/*").
    const left = Number.isInteger(count) ? count! : -1;
    if (!last) expected = left;
    for (const ride of part) rides.set(ride.id, ride);
    const wasLast = left >= 0 && part.length >= left;
    if (wasLast && rides.size >= expected) return [...rides.values()];
    if (wasLast || left < 0 || part.length === 0) {
      // 400, as the other sentences of this file for the person: a 502 would show a generic one.
      throw new AppError('No pudimos leer todos los viajes del mes. Inténtalo de nuevo.', 'CORPORATE_MONTH_INCOMPLETE', 400);
    }
    last = part.at(-1);
  }
}

export const corporateService = {
  // ─────────────────────────── Registration & Lifecycle ───────────────────────────

  async registerAccount(params: {
    name: string;
    contact_phone: string;
    contact_email?: string;
    tax_id?: string;
    created_by: string;
  }): Promise<CorporateAccount> {
    const supabase = getSupabaseClient();

    // 00601: the account, its creator's admin row and the corporate wallet in
    // one transaction. Done step by step, a failure left an account its
    // creator cannot delete, and a retry created another one.
    const { data, error } = await supabase.rpc('register_corporate_account', {
      p_created_by: params.created_by,
      p_name: params.name,
      p_contact_phone: params.contact_phone,
      p_contact_email: params.contact_email ?? null,
      p_tax_id: params.tax_id ?? null,
    });
    if (!error) return data as CorporateAccount;
    // Any other failure may arrive after the server committed (a lost
    // response), so the steps must not run again from here.
    if (!isMissingFunctionError(error)) throw error;

    logger.warn('register_corporate_account_missing', { hint: 'apply migration 00601' });

    // Until 00601 is applied, the same steps from the client, wallet first:
    // it does not depend on the account, so if it fails nothing is left
    // behind. It is keyed by the account's creator because that is how every
    // server path moving corporate money finds it (corporate_accounts.created_by).
    const { error: walletError } = await supabase.rpc('ensure_wallet_account', {
      p_user_id: params.created_by,
      p_type: 'corporate_cash',
    });
    if (walletError) throw walletError;

    const { data: created, error: accountError } = await supabase
      .from('corporate_accounts')
      .insert({
        name: params.name,
        contact_phone: params.contact_phone,
        contact_email: params.contact_email ?? null,
        tax_id: params.tax_id ?? null,
        created_by: params.created_by,
      })
      .select()
      .single();
    if (accountError) throw accountError;

    const account = created as CorporateAccount;

    // The creator's admin row: the corporate_accounts UPDATE policy and
    // getMyAccounts depend on it.
    const { error: employeeError } = await supabase.from('corporate_employees').insert({
      corporate_account_id: account.id,
      user_id: params.created_by,
      role: 'admin',
      added_by: params.created_by,
    });
    if (employeeError) throw employeeError;

    return account;
  },

  async getAccount(accountId: string): Promise<CorporateAccount | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('corporate_accounts')
      .select('*')
      .eq('id', accountId)
      .single();
    if (error && error.code !== 'PGRST116') throw error;
    return data as CorporateAccount | null;
  },

  async getMyAccounts(userId: string): Promise<CorporateAccount[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('corporate_employees')
      .select('corporate_account_id, corporate_accounts(*)')
      .eq('user_id', userId)
      .eq('is_active', true);
    if (error) throw error;
    return (data ?? [])
      .map((row: Record<string, unknown>) => (Array.isArray(row.corporate_accounts) ? row.corporate_accounts[0] : row.corporate_accounts) as CorporateAccount)
      .filter((a: CorporateAccount) => a.status === 'approved');
  },

  async updateAccount(
    accountId: string,
    updates: Partial<Pick<CorporateAccount,
      'name' | 'contact_phone' | 'contact_email' | 'tax_id' |
      'monthly_budget_trc' | 'per_ride_cap_trc' | 'allowed_service_types' |
      'allowed_hours_start' | 'allowed_hours_end'
    >>,
  ): Promise<void> {
    const limits = (['monthly_budget_trc', 'per_ride_cap_trc'] as const).filter(
      (field) => updates[field] !== undefined,
    );
    for (const field of limits) {
      const value = updates[field] as number;
      if (!Number.isInteger(value) || value < 0) {
        throw new ValidationError('El presupuesto y el tope por viaje deben ser montos enteros de 0 o más.');
      }
    }

    const supabase = getSupabaseClient();
    if (limits.length === 0) {
      const { error } = await supabase
        .from('corporate_accounts')
        .update(updates)
        .eq('id', accountId);
      if (error) throw error;
      return;
    }

    // A company admin may set its budget and cap from 00625. RLS turns anyone
    // else's update into no row, and before 00625 a trigger put the old values
    // back without an error: read the row back so neither reads as saved.
    const { data, error } = await supabase
      .from('corporate_accounts')
      .update(updates)
      .eq('id', accountId)
      .select('monthly_budget_trc, per_ride_cap_trc');
    if (error) throw error;
    const saved = (data as Array<Pick<CorporateAccount, 'monthly_budget_trc' | 'per_ride_cap_trc'>> | null)?.[0];
    if (!saved) {
      throw new AppError('Solo un administrador de la empresa puede cambiar sus límites.', 'CORPORATE_NOT_ADMIN', 400);
    }
    if (limits.some((field) => saved[field] !== updates[field])) {
      throw new AppError(
        'No se pudieron guardar el presupuesto y el tope. Vuelve a intentarlo más tarde.',
        'CORPORATE_LIMITS_NOT_SAVED',
        400,
      );
    }
  },

  // ─────────────────────────── Admin Approval ───────────────────────────

  /**
   * Approves the account. A fleet request (an account with a driver_fleets
   * row) also gets is_fleet_owner = true in the same UPDATE: the driver app
   * cannot set that flag (00418/00434), and approval is when an admin vouches
   * for the fleet. With the flag, dispatch offers the rides billed to the
   * account only to its active fleet drivers, once it has one (00336/00337).
   * An account with no fleet keeps whatever flag it had. Throws, approving
   * nothing, when the fleet lookup fails or the request is not pending any more
   * ('account_changed'). 00812 also refuses a second decision in the database,
   * whoever writes it: 'CORPORATE_REQUEST_DECIDED'. From 00812 on the server
   * does all of this in one call; the steps below are for before it.
   */
  async approveAccount(accountId: string, adminId: string): Promise<void> {
    if (await decideRequest(accountId, 'approved', null)) return;
    const supabase = getSupabaseClient();
    const hasFleet = (await fleetService.getAccountIdsWithFleet([accountId])).has(accountId);
    const { data, error } = await supabase
      .from('corporate_accounts')
      .update({
        status: 'approved',
        approved_at: new Date().toISOString(),
        ...(hasFleet ? { is_fleet_owner: true } : {}),
      })
      .eq('id', accountId)
      .eq('status', 'pending')
      .select('id');
    if (error) throw corporateServerRejection(error) ?? error;
    if (!data?.length) throw requestAlreadyDecided();

    await supabase.from('admin_actions').insert({
      admin_id: adminId,
      action: 'approve_corporate',
      target_type: 'corporate_account',
      target_id: accountId,
    });
  },

  /** Throws 'account_changed', rejecting nothing, when the request is not pending any more. */
  async rejectAccount(accountId: string, adminId: string, reason: string): Promise<void> {
    if (await decideRequest(accountId, 'rejected', reason)) return;
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('corporate_accounts')
      .update({ status: 'rejected', suspended_reason: reason })
      .eq('id', accountId)
      .eq('status', 'pending')
      .select('id');
    if (error) throw corporateServerRejection(error) ?? error;
    if (!data?.length) throw requestAlreadyDecided();

    await supabase.from('admin_actions').insert({
      admin_id: adminId,
      action: 'reject_corporate',
      target_type: 'corporate_account',
      target_id: accountId,
      reason,
    });
  },

  async suspendAccount(accountId: string, adminId: string, reason: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('corporate_accounts')
      .update({
        status: 'suspended',
        suspended_at: new Date().toISOString(),
        suspended_reason: reason,
      })
      .eq('id', accountId)
      .select('id');
    if (error) throw corporateServerRejection(error) ?? error;
    assertWritten(data);

    await supabase.from('admin_actions').insert({
      admin_id: adminId,
      action: 'suspend_corporate',
      target_type: 'corporate_account',
      target_id: accountId,
      reason,
    });
  },

  async reactivateAccount(accountId: string, adminId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('corporate_accounts')
      .update({
        status: 'approved',
        suspended_at: null,
        suspended_reason: null,
      })
      .eq('id', accountId)
      .select('id');
    if (error) throw corporateServerRejection(error) ?? error;
    assertWritten(data);

    await supabase.from('admin_actions').insert({
      admin_id: adminId,
      action: 'reactivate_corporate',
      target_type: 'corporate_account',
      target_id: accountId,
    });
  },

  // ─────────────────────────── Employee Management ───────────────────────────

  async addEmployee(
    accountId: string,
    userPhone: string,
    role: 'admin' | 'employee',
    addedBy: string,
  ): Promise<CorporateEmployeeWithUser> {
    const supabase = getSupabaseClient();

    // The account that confirmed this number by SMS (00599). users is
    // own-or-admin, so reading users.phone from here never found anyone.
    const { data: found, error: findError } = await supabase.rpc('find_user_by_phone', { p_phone: userPhone });
    if (findError) throw findError;
    const user = (Array.isArray(found) ? found[0] : found) as { id?: string; full_name?: string | null; phone?: string | null } | null | undefined;
    if (!user?.id) throw new Error('USER_NOT_FOUND');
    // The list shows them at once, without reading it again.
    const users = { full_name: user.full_name ?? '', phone: user.phone || userPhone };

    const { data, error } = await supabase
      .from('corporate_employees')
      .insert({
        corporate_account_id: accountId,
        user_id: user.id,
        role,
        added_by: addedBy,
      })
      .select()
      .single();
    if (!error) return { ...(data as CorporateEmployee), users };
    if (error.code !== '23505') throw error;

    // A removed employee keeps their row, so the key answers for them too:
    // give that row back. An active employee matches nothing here.
    const { data: former, error: formerError } = await supabase
      .from('corporate_employees')
      .update({ is_active: true, role, added_by: addedBy })
      .eq('corporate_account_id', accountId)
      .eq('user_id', user.id)
      .eq('is_active', false)
      .select()
      .maybeSingle();
    if (formerError) throw corporateServerRejection(formerError) ?? formerError;
    if (!former) throw new Error('EMPLOYEE_ALREADY_EXISTS');
    return { ...(former as CorporateEmployee), users };
  },

  /**
   * How many rides removing this person would cancel, and how many the company
   * would still pay (00855); without a person, the whole company, for the panel
   * before it suspends one. Null when the server does not have the rule yet:
   * removing somebody then touches no ride.
   */
  async getOpenRides(accountId: string, userId?: string): Promise<CompanyOpenRides | null> {
    const { data, error } = await getSupabaseClient().rpc('corporate_open_rides', {
      p_account_id: accountId,
      ...(userId ? { p_user_id: userId } : {}),
    });
    if (error) {
      if (isMissingFunctionError(error)) return null;
      throw error;
    }
    return openRides(data);
  },

  /**
   * Takes the person out. Their rides without a driver are canceled in the same
   * step, and the person gets a notice; the ones with a driver go on, paid by
   * the company (00855). `seen` is what getOpenRides answered and the question
   * showed: with other numbers the server removes nobody and this throws
   * CORPORATE_RIDES_CHANGED.
   */
  async removeEmployee(accountId: string, userId: string, seen: CompanyOpenRides | null): Promise<void> {
    const supabase = getSupabaseClient();
    if (seen) {
      const { data, error } = await supabase.rpc('remove_corporate_employee', {
        p_account_id: accountId,
        p_user_id: userId,
        p_expected_cancel: seen.to_cancel,
        p_expected_pay: seen.to_pay,
      });
      if (error) throw corporateServerRejection(error) ?? error;
      const answer = data as { removed?: boolean; error?: string } | null;
      if (answer?.removed) return;
      if (answer?.error === 'rides_changed') {
        throw new AppError('Sus viajes cambiaron. Vuelve a intentarlo.', CORPORATE_RIDES_CHANGED, 400, { ...openRides(data) });
      }
      throw notRemoved();
    }

    // Before 00855.
    const { data, error } = await supabase
      .from('corporate_employees')
      .update({ is_active: false })
      .eq('corporate_account_id', accountId)
      .eq('user_id', userId)
      .select('id');
    if (error) throw corporateServerRejection(error) ?? error;
    // RLS turns the update of anyone who does not manage the company into no
    // row, without an error. So does a list that went stale: the person's row
    // moves away when they delete their account.
    if (!data?.length) throw notRemoved();
  },

  async getEmployees(
    accountId: string,
    page = 0,
    pageSize = 20,
  ): Promise<CorporateEmployeeWithUser[]> {
    const listed = await listCompanyEmployees(accountId);
    if (listed) {
      return listed.filter((e) => e.is_active).slice(page * pageSize, (page + 1) * pageSize);
    }

    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('corporate_employees')
      .select(`*, ${ITS_USER}`)
      .eq('corporate_account_id', accountId)
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .range(page * pageSize, (page + 1) * pageSize - 1);
    if (error) throw error;
    return (data ?? []) as CorporateEmployeeWithUser[];
  },

  /**
   * The newest `limit` people of the company and how many it has, in one answer
   * (TG-444). `role` is the one of who asks: the function answers only to who
   * manages the company, and RLS leaves an employee their own row.
   */
  async readEmployees(accountId: string, limit: number, role: CorporateEmployeeRole): Promise<{ rows: CorporateEmployeeWithUser[]; total: number }> {
    const rows: CorporateEmployeeWithUser[] = [];
    // More than one round only past max_rows.
    for (;;) {
      const query = role === 'admin'
        ? currentEmployees(accountId, 'exact')
        : getSupabaseClient().from('corporate_employees').select(`*, ${ITS_USER}`, { count: 'exact' })
          .eq('corporate_account_id', accountId).eq('is_active', true);
      const { data, count, error } = await query
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(rows.length, limit - 1);
      if (error) throw error;
      const part = (data ?? []) as unknown[];
      rows.push(...(role === 'admin' ? (part as EmployeeRow[]).map(withUser) : part as CorporateEmployeeWithUser[]));
      const total = count ?? rows.length;
      if (part.length === 0 || rows.length >= Math.min(limit, total)) return { rows, total };
    }
  },

  /** The same people by pages, for the panel; getAccountEmployeeCount says how many there are. */
  async getEmployeesPage(accountId: string, options: PanelPageOptions<unknown>): Promise<PanelPageResult<CorporateEmployeeWithUser>> {
    return readPage(currentEmployees(accountId), options, ['created_at'], (row) => withUser(row as unknown as EmployeeRow));
  },

  async getEmployeeRole(
    accountId: string,
    userId: string,
  ): Promise<'admin' | 'employee' | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('corporate_employees')
      .select('role')
      .eq('corporate_account_id', accountId)
      .eq('user_id', userId)
      .eq('is_active', true)
      .single();
    if (error) return null;
    return data?.role ?? null;
  },

  // ─────────────────────────── Policy Validation ───────────────────────────

  async validateCorporateRide(
    accountId: string,
    userId: string,
    fareTrc: number,
    serviceType: ServiceTypeSlug,
    rideMode: 'passenger' | 'cargo' = 'passenger',
  ): Promise<{ valid: boolean; reason?: string }> {
    const supabase = getSupabaseClient();

    // 1. Check account is approved
    const { data: account } = await supabase
      .from('corporate_accounts')
      .select('*')
      .eq('id', accountId)
      .single();
    if (!account || account.status !== 'approved') {
      return { valid: false, reason: 'ACCOUNT_NOT_APPROVED' };
    }

    // 2. Check employee is active
    const role = await this.getEmployeeRole(accountId, userId);
    if (!role) {
      return { valid: false, reason: 'NOT_AN_EMPLOYEE' };
    }

    // 3. Per-ride fare cap
    if (account.per_ride_cap_trc > 0 && fareTrc > account.per_ride_cap_trc) {
      return { valid: false, reason: 'EXCEEDS_RIDE_CAP' };
    }

    // 4. Monthly budget
    if (account.monthly_budget_trc > 0) {
      const remaining = account.monthly_budget_trc - account.current_month_spent;
      if (fareTrc > remaining) {
        return { valid: false, reason: 'EXCEEDS_MONTHLY_BUDGET' };
      }
    }

    // 5. Kind of ride allowed: a delivery counts as 'mensajeria', whatever
    //    vehicle carries it (TG-9 point 11; the server checks the same, 00722).
    const ride = { ride_mode: rideMode, service_type: serviceType };
    if (!corporateAllowsRide(account.allowed_service_types, ride)) {
      return {
        valid: false,
        reason: corporateRideKind(ride) === 'mensajeria' ? 'DELIVERY_NOT_ALLOWED' : 'SERVICE_TYPE_NOT_ALLOWED',
      };
    }

    // 6. Allowed hours
    if (account.allowed_hours_start && account.allowed_hours_end) {
      const now = new Date();
      const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      if (currentTime < account.allowed_hours_start || currentTime > account.allowed_hours_end) {
        return { valid: false, reason: 'OUTSIDE_ALLOWED_HOURS' };
      }
    }

    return { valid: true };
  },

  // ─────────────────────────── Billing ───────────────────────────

  async recordCorporateRide(
    accountId: string,
    rideId: string,
    userId: string,
    fareTrc: number,
  ): Promise<void> {
    const supabase = getSupabaseClient();

    // Insert corporate ride record
    const { error: insertError } = await supabase
      .from('corporate_rides')
      .insert({
        corporate_account_id: accountId,
        ride_id: rideId,
        employee_user_id: userId,
        fare_trc: fareTrc,
      });
    if (insertError) throw insertError;

    // Increment current_month_spent via direct SQL update
    const account = await this.getAccount(accountId);
    if (account) {
      const { error: updateError } = await supabase
        .from('corporate_accounts')
        .update({ current_month_spent: account.current_month_spent + fareTrc })
        .eq('id', accountId);
      if (updateError) console.error('Failed to increment corporate spend:', updateError);
    }
  },

  async getCorporateRides(
    accountId: string,
    page = 0,
    pageSize = 20,
  ): Promise<CorporateRide[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('corporate_rides')
      .select('*')
      .eq('corporate_account_id', accountId)
      .order('created_at', { ascending: false })
      .range(page * pageSize, (page + 1) * pageSize - 1);
    if (error) throw error;
    return (data ?? []) as CorporateRide[];
  },

  /**
   * This month in Cuba, with the same rides as its report and its invoice.
   * Throws when they cannot be read: "0 viajes" and a whole budget left would
   * look like a fact.
   */
  async getBillingSummary(accountId: string): Promise<CorporateBillingSummary> {
    const rides = await readMonthRides(accountId, ...cubaMonthNow());
    const totalRides = rides.length;
    const totalSpent = rides.reduce((sum, r) => sum + r.fare_trc, 0);

    // Get budget
    const account = await this.getAccount(accountId);
    const budgetRemaining = account && account.monthly_budget_trc > 0
      ? Math.max(0, account.monthly_budget_trc - totalSpent)
      : -1; // -1 means unlimited

    return {
      total_rides: totalRides,
      total_spent_trc: totalSpent,
      budget_remaining_trc: budgetRemaining,
    };
  },

  // ─────────────────────────── Employee Reports ───────────────────────────

  async getEmployeeReport(
    accountId: string,
    year?: number,
    month?: number,
  ): Promise<EmployeeReport[]> {
    const [thisYear, thisMonth] = cubaMonthNow();
    const rides = await readMonthRides(accountId, year ?? thisYear, month ?? thisMonth);

    const empMap = await readEmployeeNames(accountId);

    // Aggregate by employee
    const grouped = new Map<string, { total: number; count: number; lastAt: string | null }>();
    for (const ride of rides) {
      const uid = ride.employee_user_id;
      const existing = grouped.get(uid);
      if (existing) {
        existing.total += ride.fare_trc;
        existing.count += 1;
        if (!existing.lastAt || ride.created_at > existing.lastAt) {
          existing.lastAt = ride.created_at;
        }
      } else {
        grouped.set(uid, { total: ride.fare_trc, count: 1, lastAt: ride.created_at });
      }
    }

    // Build report sorted by total spent descending
    const report: EmployeeReport[] = [];
    for (const [uid, agg] of grouped.entries()) {
      const info = empMap.get(uid) ?? { name: NO_NAME, phone: '' };
      report.push({
        user_id: uid,
        name: info.name,
        phone: info.phone,
        total_rides: agg.count,
        total_spent_trc: agg.total,
        avg_fare_trc: agg.count > 0 ? agg.total / agg.count : 0,
        last_ride_at: agg.lastAt,
      });
    }

    report.sort((a, b) => b.total_spent_trc - a.total_spent_trc);
    return report;
  },

  // ─────────────────────────── Admin Listing ───────────────────────────

  async listDirectoryPage(status: CorporateAccount['status'] | undefined, page: number): Promise<PanelPageResult<DirectoryAccount>> {
    let query = getSupabaseClient().from('corporate_accounts')
      .select('id,name,is_fleet_owner,contact_phone,contact_email,status,current_month_spent,monthly_budget_trc,created_at');
    if (status) query = query.eq('status', status);
    return readPage<DirectoryAccount>(query, { page, pageSize: 20 }, ['created_at']);
  },

  /** How many people are in the company now. null: it could not be read, and is never shown as 0. */
  async getAccountEmployeeCount(accountId: string, signal?: AbortSignal): Promise<number | null> {
    return exactTotal(() => getSupabaseClient()
      .from('corporate_employees')
      .select('id', exactHead)
      .eq('corporate_account_id', accountId)
      .eq('is_active', true), signal);
  },

  /**
   * The available balance of the wallet that funds the company (its
   * creator's corporate_cash). Only the company's admins may read it: anyone
   * else, and any failure, gets 0, so a screen opened by a plain employee
   * still loads.
   */
  async getCorporateBalance(accountId: string): Promise<number> {
    try {
      return (await readCorporateBalance(accountId)).available;
    } catch (error) {
      logger.warn('corporate_balance_unavailable', {
        accountId,
        error: String((error as { message?: string } | null)?.message ?? error),
      });
      return 0;
    }
  },

  // ─────────────────────────── Client Request Flow (00235) ───────────────────────────

  /** Corporate clients only: what a pending request says (00796), or how it was decided (00812). */
  async getRequestDetails(accountId: string): Promise<CorporateRequestPending | CorporateRequestDecision | null> {
    const { data, error } = await getSupabaseClient().rpc('get_corporate_request_details', {
      p_account_id: accountId,
    });
    if (error) throw error;
    return data as CorporateRequestPending | CorporateRequestDecision | null;
  },

  /**
   * Public-facing request submission for a regular (non-fleet) corporate
   * client. Creates a corporate_account in status='pending' so admins can
   * review it from /admin/businesses, with the operating hours and the form
   * data (sector, employees_count, estimated rides, preferred payment,
   * invoice, contact and comments) in a private row (00796).
   *
   * 00791: one server call, submit_corporate_client_request, registers the
   * account (00601) and stores those details in the same transaction. Done as
   * two calls, a failed details write left the account behind and a retry
   * registered a second company (TG-234). There is no second path: whatever
   * the error (PostgREST missing the function included, and whatever its
   * message says), it is thrown as is and nothing else is written. 00796 is
   * applied before any client ships this.
   *
   * created_by is the user who started filling the form. The request is sent
   * only while the signed-in user is still that person; otherwise it throws
   * CORPORATE_REQUEST_SESSION_CHANGED without a server call. The server makes
   * the same check (p_expected_user_id), and auth.uid() alone is the author.
   */
  async submitClientRequest(params: {
    name: string;
    contact_phone: string;
    contact_name?: string;
    contact_email?: string;
    tax_id?: string;
    created_by: string;
    sector?: string;
    employees_count_range?: string;
    estimated_rides_per_month?: number;
    operating_hours_start?: string;
    operating_hours_end?: string;
    preferred_payment?: CorporatePreferredPayment;
    requires_invoice?: boolean;
    comments?: string;
    /** One UUID per logical submission, reused on every retry (TG-273). */
    request_id: string;
  }): Promise<CorporateAccount> {
    const supabase = getSupabaseClient();
    if (!isCorporateRequestId(params.request_id)) {
      throw new ValidationError('Revisa los datos de la solicitud y vuelve a enviarla.', { field: 'request_id' });
    }
    const contactName = params.contact_name?.trim();
    if (contactName && contactName.length > 200) {
      throw new ValidationError('Revisa el nombre del responsable.', { field: 'contact_name' });
    }
    const rides = params.estimated_rides_per_month;
    if (rides != null && (!Number.isInteger(rides) || rides < 0 || rides > 2147483647)) {
      throw new ValidationError('Revisa la cantidad de viajes.', { field: 'estimated_rides_per_month' });
    }
    if (params.comments && corporateRequestCommentTooLong(params.comments)) {
      throw new ValidationError(
        `El comentario puede tener hasta ${CORPORATE_REQUEST_COMMENT_MAX} caracteres.`,
        { field: 'comments', max: CORPORATE_REQUEST_COMMENT_MAX },
      );
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const sessionUser = sessionData.session?.user?.id ?? null;
    if (!params.created_by || sessionUser !== params.created_by) {
      throw sessionChangedError();
    }

    const requestNotes = {
      // Keep the original six-key payload for blank contacts on a retry.
      ...(contactName ? { contact_name: contactName } : {}),
      sector: params.sector ?? null,
      employees_count_range: params.employees_count_range ?? null,
      estimated_rides_per_month: params.estimated_rides_per_month ?? null,
      preferred_payment: preferredPaymentOrNull(params.preferred_payment),
      requires_invoice: params.requires_invoice ?? false,
      comments: params.comments?.trim() || null,
    };

    // Only the keyed function (00793). A missing function or an ambiguous
    // error is surfaced as is: falling back to the unkeyed 00791 call could
    // register a second company for a request that already committed.
    const { data, error } = await supabase.rpc('submit_corporate_client_request_keyed', {
      p_expected_user_id: params.created_by,
      p_request_id: params.request_id,
      p_name: params.name,
      p_contact_phone: params.contact_phone,
      p_contact_email: params.contact_email ?? null,
      p_tax_id: params.tax_id ?? null,
      p_hours_start: params.operating_hours_start || null,
      p_hours_end: params.operating_hours_end || null,
      p_request: requestNotes,
    });
    if (error) {
      if ((error as { details?: string | null }).details === 'corporate_request_session_changed') {
        throw sessionChangedError();
      }
      if ((error as { details?: string | null }).details === 'corporate_request_key_conflict') {
        throw new AppError(
          'Ya recibimos esta solicitud con otros datos. Revisa el estado de tu solicitud.',
          CORPORATE_REQUEST_KEY_CONFLICT,
          409,
        );
      }
      throw error;
    }
    return data as CorporateAccount;
  },

  /**
   * The account a request id of the signed-in user produced, or null when it
   * produced none (00793, owner only). Throws when the lookup cannot answer:
   * the form then keeps the id, so a later send is still a replay.
   */
  async findClientRequestByKey(requestId: string): Promise<CorporateRequestReceipt | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_corporate_client_request_receipt', {
      p_request_id: requestId,
    });
    if (error) throw error;
    const receipt = data as Partial<CorporateRequestReceipt> | null;
    return receipt && typeof receipt.account_id === 'string'
      ? {
          account_id: receipt.account_id,
          status: String(receipt.status ?? ''),
          name: typeof receipt.name === 'string' ? receipt.name : null,
        }
      : null;
  },

  /**
   * Returns the user's most recent corporate client request (any status).
   * Used by the client app and the web to render the right state on
   * /profile/corporate: form, "in review", "rejected — resubmit", or full
   * dashboard.
   *
   * A fleet request is not a client request. The driver app sends it as an
   * account plus its driver_fleets row, and only an admin can set
   * is_fleet_owner (00418/00434), so an account with either one is skipped.
   * Without the row check a pending fleet showed here as a client request in
   * review, and a rejected one offered the client form to send it again.
   * Returns null also when a lookup fails: the app treats that as no request.
   * The web reads readRequestStatus, to say that it could not know (TG-17).
   */
  async getRequestStatus(userId: string): Promise<CorporateAccount | null> {
    return corporateService.readRequestStatus(userId).catch(() => null);
  },

  /** The same, but it throws when it could not be read: that is not "no request" (TG-17). */
  async readRequestStatus(userId: string): Promise<CorporateAccount | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('corporate_accounts')
      .select('*')
      .eq('created_by', userId)
      .eq('is_fleet_owner', false)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true });
    if (error) throw error;
    const accounts = (data ?? []) as CorporateAccount[];
    if (accounts.length === 0) return null;

    const withFleet = await fleetService.getAccountIdsWithFleet(accounts.map((a) => a.id));
    return accounts.find((a) => !withFleet.has(a.id)) ?? null;
  },

  /**
   * Admin: set the variable commission rate for a corporate account.
   * Decimal percent (e.g. 8.5 = 8.5%). Pass null to revert to the
   * platform default. complete_ride_and_pay (00236) reads this column
   * at billing time, applying the discount to the rider while keeping
   * driver earnings whole.
   */
  async setCommissionPercent(
    accountId: string,
    percent: number | null,
    adminId: string,
  ): Promise<void> {
    if (percent !== null && (percent < 0 || percent > 15)) {
      throw new Error('COMMISSION_OUT_OF_RANGE');
    }
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('corporate_accounts')
      .update({ commission_percent: percent })
      .eq('id', accountId);
    if (error) throw error;

    await supabase.from('admin_actions').insert({
      admin_id: adminId,
      action: 'set_corporate_commission',
      target_type: 'corporate_account',
      target_id: accountId,
      reason: percent === null ? 'reverted to platform default' : `${percent}%`,
    });
  },
};
