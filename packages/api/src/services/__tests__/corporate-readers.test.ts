import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// In-memory stand-in for the reads behind a company's balance and employee
// list, following the live schema and RLS (checked against production on
// 2026-10-07):
//  - a company's money is the corporate_cash wallet of its creator
//    (corporate_accounts.created_by); no wallet row exists under a company id.
//  - wallet_accounts and users are own-or-admin: a company admin cannot read
//    another user's wallet or user row directly.
//  - get_corporate_balance / get_corporate_employees (00624) answer 42501 to
//    anyone who is not an admin of the company; before 00624 they resolve with
//    PGRST202, like any RPC the database does not have.
//  - find_user_by_phone returns the one active account that confirmed the
//    number, or no row.
//  - corporate_employees keeps a removed person's row, so its key on (company,
//    user) answers 23505 to a former employee too. Only an active admin of the
//    company updates its rows (00675): RLS turns anyone else's update into no
//    row, without an error, and a trigger refuses to take the creator out.
//  - corporate_open_rides / remove_corporate_employee exist since 00855 and
//    answer to an admin of the company only.
// Every call resolves { data, error } and nothing throws, as in postgrest-js.
type Row = Record<string, unknown>;
type QueryError = { code: string; message: string; details: string | null; hint: string | null };
type Result = { data: unknown; error: QueryError | null };

const CREATOR = '00000000-0000-4000-8000-000000000011';
const SECOND_ADMIN = '00000000-0000-4000-8000-000000000012';
const EMPLOYEE = '00000000-0000-4000-8000-000000000013';
const COMPANY = '00000000-0000-4000-8000-0000000000a1';

function queryError(code: string, message: string, details: string | null = null): QueryError {
  return { code, message, details, hint: null };
}
const missingFunction = (fn: string, args: Row) =>
  queryError('PGRST202', `Could not find the function public.${fn}(${Object.keys(args).sort().join(', ')}) in the schema cache`);
const notCompanyAdmin = queryError('42501', 'Solo un administrador de la empresa puede ver su saldo.', 'not_corporate_admin');
const CREATOR_PROTECTED = 'Quien creó la empresa no se puede quitar ni cambiar de rol: los viajes se pagan con su billetera.';

let signedIn: string;
let applied00624: boolean;
let applied00855: boolean;
/** The person's rides now: without a driver, and with one. */
let openNow: { to_cancel: number; to_pay: number };
let updateFailure: QueryError | null;
/** The next read of this table fails. */
let readFailure: Partial<Record<string, QueryError>>;
let rpcFailure: Partial<Record<string, QueryError>>;
let rpcCalls: Array<{ fn: string; args: Row }>;
let reads: Array<{ table: string; filters: Array<[string, unknown]> }>;
let inserts: Array<{ table: string; row: Row }>;
let db: { corporate_accounts: Row[]; corporate_employees: Row[]; wallet_accounts: Row[]; users: Row[]; corporate_rides: Row[] };

const admins = () => db.corporate_employees.filter((e) => e.role === 'admin' && e.is_active).map((e) => e.user_id);

// A query is built before it is sent: these few rows fit in one part whatever the order and the limit.
function rpc(fn: string, args: Row) {
  const query = Object.assign(answerRpc(fn, args), { order: () => query, limit: () => query, or: () => query });
  return query;
}

function answerRpc(fn: string, args: Row): Promise<Result> {
  rpcCalls.push({ fn, args });
  const failure = rpcFailure[fn];
  if (failure) return Promise.resolve({ data: null, error: failure });
  if (fn === 'find_user_by_phone') {
    const user = db.users.find((u) => u.confirmed_phone === args.p_phone);
    return Promise.resolve({ data: user ? [{ id: user.id, full_name: user.full_name, phone: user.confirmed_phone }] : [], error: null });
  }
  if ((fn === 'get_corporate_balance' || fn === 'get_corporate_employees') && applied00624) {
    if (!admins().includes(signedIn)) return Promise.resolve({ data: null, error: notCompanyAdmin });
    if (fn === 'get_corporate_balance') {
      const account = db.corporate_accounts.find((a) => a.id === args.p_account_id);
      if (!account) return Promise.resolve({ data: [], error: null });
      const wallet = db.wallet_accounts.find((w) => w.user_id === account.created_by && w.account_type === 'corporate_cash');
      return Promise.resolve({ data: [{ available: wallet?.balance ?? 0, held: wallet?.held_balance ?? 0 }], error: null });
    }
    const rows = db.corporate_employees
      .filter((e) => e.corporate_account_id === args.p_account_id)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) // newest first, like the function
      .map((e) => {
        const user = db.users.find((u) => u.id === e.user_id);
        return { ...e, full_name: user?.full_name ?? null, phone: user?.phone ?? null };
      });
    return Promise.resolve({ data: rows, error: null });
  }
  if (fn === 'corporate_open_rides' && applied00855) {
    return Promise.resolve(admins().includes(signedIn) ? { data: { ...openNow }, error: null } : { data: null, error: notCompanyAdmin });
  }
  if (fn === 'remove_corporate_employee' && applied00855) {
    if (!admins().includes(signedIn)) return Promise.resolve({ data: null, error: notCompanyAdmin });
    if (args.p_user_id === CREATOR) return Promise.resolve({ data: null, error: queryError('P0001', CREATOR_PROTECTED, 'corporate_creator_protected') });
    const person = db.corporate_employees.find((e) => e.user_id === args.p_user_id && e.is_active);
    if (!person) return Promise.resolve({ data: { error: 'not_removed' }, error: null });
    if (args.p_expected_cancel !== openNow.to_cancel || args.p_expected_pay !== openNow.to_pay) {
      return Promise.resolve({ data: { error: 'rides_changed', ...openNow }, error: null });
    }
    person.is_active = false;
    return Promise.resolve({ data: { removed: true, ...openNow }, error: null });
  }
  return Promise.resolve({ data: null, error: missingFunction(fn, args) });
}

// RLS as prod: wallets and users are own-or-admin (no platform admin here);
// a company admin reads every employee row of the company, anyone else only their own.
function visible(table: string, row: Row): boolean {
  if (table === 'wallet_accounts') return row.user_id === signedIn;
  if (table === 'users') return row.id === signedIn;
  if (table === 'corporate_employees') return admins().includes(signedIn) || row.user_id === signedIn;
  return true;
}

// What an UPDATE answers: the rows it changed, as the caller's RLS allows.
function runUpdate(table: string, patch: Row, filters: Array<[string, unknown]>): Result {
  if (updateFailure) return { data: null, error: updateFailure };
  const targets = (db[table as keyof typeof db] as Row[])
    .filter((r) => admins().includes(signedIn))
    .filter((r) => filters.every(([col, value]) => r[col] === value));
  if (targets.some((r) => r.user_id === CREATOR) && (patch.is_active === false || patch.role === 'employee')) {
    return { data: null, error: queryError('P0001', CREATOR_PROTECTED, 'corporate_creator_protected') };
  }
  for (const r of targets) Object.assign(r, patch);
  return { data: targets.map((r) => ({ ...r })), error: null };
}

function from(table: string) {
  const filters: Array<[string, unknown]> = [];
  let range: [number, number] | null = null;
  const rows = (): Row[] => {
    const source = db[table as keyof typeof db] as Row[];
    return source
      .filter((r) => visible(table, r))
      .filter((r) => filters.every(([col, value]) => r[col] === value))
      .map((r) => {
        if (table !== 'corporate_employees') return r;
        const user = db.users.find((u) => u.id === r.user_id);
        // The users(...) embed obeys users' RLS: a hidden user row embeds as null.
        return { ...r, users: user && visible('users', user) ? { full_name: user.full_name, phone: user.phone } : null };
      });
  };
  const record = () => reads.push({ table, filters: [...filters] });
  const builder = {
    select: () => builder,
    eq: (col: string, value: unknown) => {
      filters.push([col, value]);
      return builder;
    },
    order: () => builder,
    gte: () => builder,
    lt: () => builder,
    limit: () => builder,
    range: (a: number, b: number) => {
      range = [a, b];
      return builder;
    },
    maybeSingle: () => {
      record();
      const found = rows();
      if (found.length > 1) return Promise.resolve({ data: null, error: queryError('PGRST116', 'JSON object requested, multiple (or no) rows returned') });
      return Promise.resolve({ data: found[0] ?? null, error: null });
    },
    single: () => {
      record();
      if (readFailure[table]) return Promise.resolve({ data: null, error: readFailure[table] });
      const found = rows();
      if (found.length !== 1) return Promise.resolve({ data: null, error: queryError('PGRST116', 'JSON object requested, multiple (or no) rows returned') });
      return Promise.resolve({ data: found[0], error: null });
    },
    insert: (row: Row) => {
      inserts.push({ table, row });
      const taken = db.corporate_employees.some(
        (e) => e.corporate_account_id === row.corporate_account_id && e.user_id === row.user_id,
      );
      const result: Result = taken
        ? { data: null, error: queryError('23505', 'duplicate key value violates unique constraint "corporate_employees_corporate_account_id_user_id_key"') }
        : { data: { id: 'employee-new', is_active: true, ...row }, error: null };
      return {
        select: () => ({
          single: () => Promise.resolve(result),
        }),
      };
    },
    update: (patch: Row) => {
      const updated = {
        eq: (col: string, value: unknown) => {
          filters.push([col, value]);
          return updated;
        },
        select: () => ({
          maybeSingle: () => {
            const { data, error } = runUpdate(table, patch, filters);
            if (error) return Promise.resolve({ data: null, error });
            const rows = data as Row[];
            if (rows.length > 1) return Promise.resolve({ data: null, error: queryError('PGRST116', 'JSON object requested, multiple (or no) rows returned') });
            return Promise.resolve({ data: rows[0] ?? null, error: null });
          },
          then: (resolve: (value: Result) => unknown, reject?: (reason: unknown) => unknown) =>
            Promise.resolve(runUpdate(table, patch, filters)).then(resolve, reject),
        }),
      };
      return updated;
    },
    then: (resolve: (value: Result) => unknown, reject?: (reason: unknown) => unknown) => {
      record();
      if (readFailure[table]) return Promise.resolve({ data: null, error: readFailure[table] }).then(resolve, reject);
      let found = rows();
      if (range) found = found.slice(range[0], range[1] + 1);
      return Promise.resolve({ data: found, count: found.length, error: null }).then(resolve, reject);
    },
  };
  return builder;
}

vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ from, rpc }),
}));

import { CORPORATE_RIDES_CHANGED, corporateService } from '../corporate.service';
import { walletService } from '../wallet.service';

// Parameter names of the latest migration that defines `fn` (PostgREST
// resolves a function by the exact set of argument names).
function declaredParams(fn: string): string[] {
  const dir = fileURLToPath(new URL('../../../../../supabase/migrations/', import.meta.url));
  const header = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\s*\\(([^;]*?)\\)\\s*RETURNS`, 'i');
  const latest = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => readFileSync(join(dir, file), 'utf8').match(header)?.[1])
    .filter((params): params is string => params !== undefined)
    .at(-1);
  return (latest ?? '')
    .split(',')
    .map((param) => param.trim().split(/\s+/)[0] ?? '')
    .filter(Boolean)
    .sort();
}

beforeEach(() => {
  signedIn = SECOND_ADMIN;
  applied00624 = true;
  applied00855 = true;
  openNow = { to_cancel: 0, to_pay: 0 };
  updateFailure = null;
  readFailure = {};
  rpcFailure = {};
  rpcCalls = [];
  reads = [];
  inserts = [];
  db = {
    corporate_accounts: [{ id: COMPANY, name: 'Clínica Sol', created_by: CREATOR, status: 'approved' }],
    corporate_employees: [
      { id: 'e1', corporate_account_id: COMPANY, user_id: CREATOR, role: 'admin', is_active: true, added_by: CREATOR, created_at: '2026-10-01T10:00:00Z' },
      { id: 'e2', corporate_account_id: COMPANY, user_id: SECOND_ADMIN, role: 'admin', is_active: true, added_by: CREATOR, created_at: '2026-10-02T10:00:00Z' },
      { id: 'e3', corporate_account_id: COMPANY, user_id: EMPLOYEE, role: 'employee', is_active: true, added_by: CREATOR, created_at: '2026-10-03T10:00:00Z' },
      { id: 'e4', corporate_account_id: COMPANY, user_id: 'former', role: 'employee', is_active: false, added_by: CREATOR, created_at: '2026-10-04T10:00:00Z' },
    ],
    wallet_accounts: [{ id: 'w1', user_id: CREATOR, account_type: 'corporate_cash', balance: 5000, held_balance: 100 }],
    users: [
      { id: CREATOR, full_name: 'Ana', phone: '+5350000001', confirmed_phone: '+5350000001' },
      { id: SECOND_ADMIN, full_name: 'Beto', phone: '+5350000002', confirmed_phone: '+5350000002' },
      { id: EMPLOYEE, full_name: 'Cora', phone: '+5350000003', confirmed_phone: '+5350000003' },
      { id: 'former', full_name: 'Fede', phone: '+5350000006', confirmed_phone: '+5350000006' },
      { id: 'unconfirmed', full_name: 'Gil', phone: '+5350000007', confirmed_phone: null },
      { id: 'new-hire', full_name: 'Hugo', phone: '+5350000008', confirmed_phone: '+5350000008' },
    ],
    corporate_rides: [
      { id: 'cr1', corporate_account_id: COMPANY, employee_user_id: EMPLOYEE, fare_trc: 300, created_at: '2026-10-05T10:00:00Z' },
      { id: 'cr2', corporate_account_id: COMPANY, employee_user_id: 'former', fare_trc: 200, created_at: '2026-10-04T12:00:00Z' },
    ],
  };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('the company balance (00624)', () => {
  it('reads the wallet that funds the company, which a second admin cannot read directly', async () => {
    await expect(walletService.getCorporateBalance(COMPANY)).resolves.toEqual({ available: 5000, held: 100 });
    expect(rpcCalls.map((c) => c.fn)).toEqual(['get_corporate_balance']);
  });

  it('sends the argument names the migration declares', async () => {
    await walletService.getCorporateBalance(COMPANY);
    expect(Object.keys(rpcCalls[0]!.args).sort()).toEqual(declaredParams('get_corporate_balance'));
  });

  it('shows 0 for a company the server does not know', async () => {
    await expect(walletService.getCorporateBalance('unknown')).resolves.toEqual({ available: 0, held: 0 });
  });

  it('before 00624, reads the creator\'s wallet instead of a wallet keyed by the company id', async () => {
    applied00624 = false;
    signedIn = CREATOR;
    await expect(walletService.getCorporateBalance(COMPANY)).resolves.toEqual({ available: 5000, held: 100 });
    const walletReads = reads.filter((r) => r.table === 'wallet_accounts');
    expect(walletReads.length).toBeGreaterThan(0);
    for (const r of walletReads) expect(r.filters).toContainEqual(['user_id', CREATOR]);
  });

  it('refuses an employee who is not an admin: an error, not a 0 (TG-459)', async () => {
    signedIn = EMPLOYEE;
    await expect(walletService.getCorporateBalance(COMPANY)).rejects.toMatchObject({ code: '42501' });
  });

  it('what a new ride can take: not what is held, and nothing is said to whoever may not read it (TG-486)', async () => {
    await expect(corporateService.readFreeBalance(COMPANY)).resolves.toBe(4900);
    signedIn = EMPLOYEE;
    await expect(corporateService.readFreeBalance(COMPANY)).resolves.toBeNull();
    rpcFailure.get_corporate_balance = queryError('', 'TypeError: Network request failed');
    await expect(corporateService.readFreeBalance(COMPANY)).rejects.toMatchObject({ message: 'TypeError: Network request failed' });
  });

  it('surfaces an unexpected failure', async () => {
    rpcFailure.get_corporate_balance = queryError('', 'TypeError: Network request failed');
    await expect(walletService.getCorporateBalance(COMPANY)).rejects.toMatchObject({ message: 'TypeError: Network request failed' });
  });
});

describe('the billing of the month (TG-459)', () => {
  const timeout = () => queryError('57014', 'canceling statement due to statement timeout');

  it('adds up the rides and takes them off the monthly budget', async () => {
    db.corporate_accounts[0]!.monthly_budget_trc = 2000;
    await expect(corporateService.getBillingSummary(COMPANY)).resolves.toEqual({
      total_rides: 2, total_spent_trc: 500, budget_remaining_trc: 1500,
    });
  });

  it('a month without rides is a real 0, with the whole budget left', async () => {
    db.corporate_rides = [];
    db.corporate_accounts[0]!.monthly_budget_trc = 2000;
    await expect(corporateService.getBillingSummary(COMPANY)).resolves.toEqual({
      total_rides: 0, total_spent_trc: 0, budget_remaining_trc: 2000,
    });
  });

  it('rides that cannot be read are an error, not 0 rides and the whole budget', async () => {
    db.corporate_accounts[0]!.monthly_budget_trc = 2000;
    readFailure.corporate_rides = timeout();
    await expect(corporateService.getBillingSummary(COMPANY)).rejects.toMatchObject({ code: '57014' });
  });

  it('a company that cannot be read is an error, not an unlimited budget', async () => {
    readFailure.corporate_accounts = timeout();
    await expect(corporateService.getBillingSummary(COMPANY)).rejects.toMatchObject({ code: '57014' });
    readFailure = {};
    db.corporate_accounts = [];
    await expect(corporateService.getBillingSummary(COMPANY)).rejects.toThrow();
  });
});

describe('the company employees (00624)', () => {
  it('lists the active employees with their names and phones, which users RLS hides from a company admin', async () => {
    const employees = await corporateService.getEmployees(COMPANY);
    expect(employees.map((e) => [e.users.full_name, e.users.phone, e.role])).toEqual([
      ['Cora', '+5350000003', 'employee'],
      ['Beto', '+5350000002', 'admin'],
      ['Ana', '+5350000001', 'admin'],
    ]);
    expect(Object.keys(rpcCalls[0]!.args).sort()).toEqual(declaredParams('get_corporate_employees'));
  });

  it('pages the active employees', async () => {
    const page = await corporateService.getEmployees(COMPANY, 1, 2);
    expect(page.map((e) => e.users.full_name)).toEqual(['Ana']);
  });

  it('before 00624, falls back to the direct read', async () => {
    applied00624 = false;
    const employees = await corporateService.getEmployees(COMPANY);
    expect(employees).toHaveLength(3);
    expect(reads.some((r) => r.table === 'corporate_employees')).toBe(true);
  });

  it('an employee who is not an admin still gets what RLS lets them read', async () => {
    signedIn = EMPLOYEE;
    const employees = await corporateService.getEmployees(COMPANY);
    expect(employees.map((e) => e.user_id)).toEqual([EMPLOYEE]);
  });

  it('the monthly report names every employee, the former ones too', async () => {
    const report = await corporateService.getEmployeeReport(COMPANY, 2026, 10);
    expect(report.map((r) => [r.name, r.phone, r.total_spent_trc])).toEqual([
      ['Cora', '+5350000003', 300],
      ['Fede', '+5350000006', 200],
    ]);
  });
});

describe('adding an employee', () => {
  it('finds the person by the phone their account confirmed, and adds them', async () => {
    signedIn = CREATOR;
    await corporateService.addEmployee(COMPANY, '+5350000008', 'employee', CREATOR);
    expect(rpcCalls).toEqual([{ fn: 'find_user_by_phone', args: { p_phone: '+5350000008' } }]);
    expect(inserts).toEqual([
      { table: 'corporate_employees', row: { corporate_account_id: COMPANY, user_id: 'new-hire', role: 'employee', added_by: CREATOR } },
    ]);
    expect(reads.some((r) => r.table === 'users')).toBe(false);
  });

  it('brings a former employee back on their own row, with the role chosen now', async () => {
    signedIn = SECOND_ADMIN;
    const employee = await corporateService.addEmployee(COMPANY, '+5350000006', 'admin', SECOND_ADMIN);
    expect(employee).toMatchObject({ id: 'e4', user_id: 'former', role: 'admin', is_active: true, added_by: SECOND_ADMIN });
    expect(db.corporate_employees.filter((e) => e.user_id === 'former')).toHaveLength(1);
  });

  it('leaves an active employee as they are and says they are already there', async () => {
    signedIn = CREATOR;
    await expect(corporateService.addEmployee(COMPANY, '+5350000003', 'admin', CREATOR)).rejects.toThrow('EMPLOYEE_ALREADY_EXISTS');
    expect(db.corporate_employees.find((e) => e.user_id === EMPLOYEE)).toMatchObject({ role: 'employee', added_by: CREATOR });
  });

  it('surfaces a failed reactivation instead of saying the person is already there', async () => {
    signedIn = CREATOR;
    updateFailure = queryError('42P17', 'infinite recursion detected in policy for relation "corporate_employees"');
    await expect(corporateService.addEmployee(COMPANY, '+5350000006', 'employee', CREATOR)).rejects.toMatchObject({ code: '42P17' });
  });

  it('gives the screen the server\'s reason when the creator would come back without being an admin', async () => {
    db.corporate_employees.find((e) => e.user_id === CREATOR)!.is_active = false; // a platform admin took them out
    await expect(corporateService.addEmployee(COMPANY, '+5350000001', 'employee', SECOND_ADMIN)).rejects.toMatchObject({
      code: 'CORPORATE_CREATOR_PROTECTED',
      statusCode: 400,
      message: CREATOR_PROTECTED,
    });
  });

  it('a number no account confirmed is not found', async () => {
    signedIn = CREATOR;
    await expect(corporateService.addEmployee(COMPANY, '+5350000007', 'employee', CREATOR)).rejects.toThrow('USER_NOT_FOUND');
    expect(inserts).toEqual([]);
  });

  it('surfaces a failed lookup (for example the hourly limit) instead of saying not found', async () => {
    signedIn = CREATOR;
    rpcFailure.find_user_by_phone = queryError('P0001', 'Rate limit exceeded: max 30 phone lookups per hour');
    await expect(corporateService.addEmployee(COMPANY, '+5350000003', 'employee', CREATOR)).rejects.toMatchObject({ code: 'P0001' });
    expect(inserts).toEqual([]);
  });
});

describe('the open rides of a person who is removed (00855)', () => {
  const isActive = (user: string) => db.corporate_employees.find((e) => e.user_id === user)!.is_active;

  it('counts the ones that would be canceled and the ones the company still pays', async () => {
    openNow = { to_cancel: 2, to_pay: 1 };
    await expect(corporateService.getOpenRides(COMPANY, EMPLOYEE)).resolves.toEqual({ to_cancel: 2, to_pay: 1 });
    expect(Object.keys(rpcCalls[0]!.args).sort()).toEqual(declaredParams('corporate_open_rides'));
  });

  it('asks for the whole company without a person, as the panel does before suspending one', async () => {
    await corporateService.getOpenRides(COMPANY);
    expect(rpcCalls).toEqual([{ fn: 'corporate_open_rides', args: { p_account_id: COMPANY } }]);
  });

  it('is null on a server without the rule, and an error is never "no rides"', async () => {
    applied00855 = false;
    await expect(corporateService.getOpenRides(COMPANY, EMPLOYEE)).resolves.toBeNull();
    applied00855 = true;
    signedIn = EMPLOYEE;
    await expect(corporateService.getOpenRides(COMPANY, EMPLOYEE)).rejects.toMatchObject({ code: '42501' });
    signedIn = CREATOR;
    (openNow as unknown) = { to_cancel: null };
    await expect(corporateService.getOpenRides(COMPANY, EMPLOYEE)).rejects.toMatchObject({ code: 'CORPORATE_OPEN_RIDES_UNREADABLE' });
  });

  it('removes with the numbers the question showed, in one call of the server', async () => {
    openNow = { to_cancel: 1, to_pay: 2 };
    await corporateService.removeEmployee(COMPANY, EMPLOYEE, { to_cancel: 1, to_pay: 2 });
    expect(rpcCalls).toEqual([{
      fn: 'remove_corporate_employee',
      args: { p_account_id: COMPANY, p_user_id: EMPLOYEE, p_expected_cancel: 1, p_expected_pay: 2 },
    }]);
    expect(Object.keys(rpcCalls[0]!.args).sort()).toEqual(declaredParams('remove_corporate_employee'));
    expect(isActive(EMPLOYEE)).toBe(false);
  });

  it('removes nobody when a driver took one meanwhile, and gives the numbers of now', async () => {
    openNow = { to_cancel: 0, to_pay: 2 };
    await expect(corporateService.removeEmployee(COMPANY, EMPLOYEE, { to_cancel: 1, to_pay: 1 })).rejects.toMatchObject({
      code: CORPORATE_RIDES_CHANGED,
      details: { to_cancel: 0, to_pay: 2 },
    });
    expect(isActive(EMPLOYEE)).toBe(true);
  });

  it('gives the reason when nobody was removed', async () => {
    const seen = { to_cancel: 0, to_pay: 0 };
    await expect(corporateService.removeEmployee(COMPANY, 'former', seen)).rejects.toMatchObject({ code: 'CORPORATE_EMPLOYEE_NOT_REMOVED', statusCode: 400 });
    await expect(corporateService.removeEmployee(COMPANY, CREATOR, seen)).rejects.toMatchObject({ code: 'CORPORATE_CREATOR_PROTECTED', message: CREATOR_PROTECTED });
    signedIn = EMPLOYEE;
    await expect(corporateService.removeEmployee(COMPANY, SECOND_ADMIN, seen)).rejects.toMatchObject({ code: '42501' });
    expect([CREATOR, SECOND_ADMIN].map(isActive)).toEqual([true, true]);
  });
});

describe('removing an employee before 00855', () => {
  it('takes the person out of the list and keeps their row for the reports', async () => {
    await corporateService.removeEmployee(COMPANY, EMPLOYEE, null);
    expect(db.corporate_employees.find((e) => e.user_id === EMPLOYEE)).toMatchObject({ is_active: false });
    const employees = await corporateService.getEmployees(COMPANY);
    expect(employees.map((e) => e.user_id)).not.toContain(EMPLOYEE);
  });

  it('says so when the caller does not manage the company, which RLS answers with no row', async () => {
    signedIn = EMPLOYEE;
    await expect(corporateService.removeEmployee(COMPANY, SECOND_ADMIN, null)).rejects.toMatchObject({
      code: 'CORPORATE_EMPLOYEE_NOT_REMOVED',
      statusCode: 400,
    });
    expect(db.corporate_employees.find((e) => e.user_id === SECOND_ADMIN)).toMatchObject({ is_active: true });
  });

  it('does not blame an admin for a list that went stale', async () => {
    const error = await corporateService.removeEmployee(COMPANY, 'deleted-their-account', null).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'CORPORATE_EMPLOYEE_NOT_REMOVED', statusCode: 400 });
    expect((error as Error).message).toContain('ya no está en la empresa');
  });

  it('gives the screen the server\'s reason when the person created the company', async () => {
    await expect(corporateService.removeEmployee(COMPANY, CREATOR, null)).rejects.toMatchObject({
      code: 'CORPORATE_CREATOR_PROTECTED',
      statusCode: 400,
      message: CREATOR_PROTECTED,
    });
    expect(db.corporate_employees.find((e) => e.user_id === CREATOR)).toMatchObject({ is_active: true });
  });

  it('surfaces any other failure', async () => {
    updateFailure = queryError('42P17', 'infinite recursion detected in policy for relation "corporate_employees"');
    await expect(corporateService.removeEmployee(COMPANY, EMPLOYEE, null)).rejects.toMatchObject({ code: '42P17' });
  });
});
