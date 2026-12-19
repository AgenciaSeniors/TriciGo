import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// In-memory stand-in for what registerAccount touches. It follows the live
// schema and postgrest-js 2.99.1 on the points this suite depends on
// (checked against production on 2026-09-27):
//  - wallet_accounts.user_id is a foreign key to users(id), unique per
//    (user_id, account_type). ensure_wallet_account is idempotent, and a
//    direct call from a signed-in non-admin may only create the caller's own
//    wallet: any other p_user_id fails with 42501 (00591) before the foreign
//    key is even reached. That is why a wallet keyed by the corporate account
//    id could never be created.
//  - corporate_accounts' INSERT policy requires created_by = auth.uid(), and
//    corporate_employees' bootstrap policy lets that creator add themselves as
//    the first admin of the account.
//  - an RPC the database does not have resolves with PGRST202.
//  - a request that never reaches the server resolves, it does not throw, with
//    code '' and message 'TypeError: Network request failed'.
// Every call resolves { data, error } and nothing throws, as in postgrest-js.
type Row = Record<string, unknown>;
type QueryError = { code: string; message: string; details: string | null; hint: string | null };
type Result = { data: unknown; error: QueryError | null };
type Failure =
  | 'corporate_accounts'
  | 'corporate_employees'
  | 'ensure_wallet_account'
  | 'register_corporate_account'
  | 'submit_corporate_client_request'
  | 'submit_corporate_client_request_keyed'
  | 'get_corporate_client_request_receipt';

const OWNER = '00000000-0000-4000-8000-000000000011';
const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';
const REQUEST_ID = '7c1f3c1e-2d0a-4b4e-9b1e-3f6a0d27a273';

function queryError(code: string, message: string, details: string | null = null): QueryError {
  return { code, message, details, hint: null };
}

const CONNECTION_LOST = queryError('', 'TypeError: Network request failed');
const RLS_DENIED = (table: string) =>
  queryError('42501', `new row violates row-level security policy for table "${table}"`);

let signedIn: string;
let users: Set<string>;
let db: { corporate_accounts: Row[]; corporate_employees: Row[]; wallet_accounts: Row[] };
let failures: Partial<Record<Failure, QueryError>>;
let registerRpcApplied: boolean;
let submitRpcApplied: boolean;
let rpcCalls: Array<{ fn: string; args: Row }>;
let tablesWritten: string[];
let receiptAnswer: unknown;

// The row register_corporate_account returns when it exists (00601).
const serverAccount = {
  id: ACCOUNT,
  name: 'Clínica Sol',
  contact_phone: '+5351234567',
  contact_email: null,
  tax_id: null,
  status: 'pending',
  is_fleet_owner: false,
  created_by: OWNER,
  created_at: '2026-09-27T14:00:00+00:00',
};

function ensureWallet(args: Row): Result {
  const userId = args.p_user_id as string;
  const type = args.p_type as string;
  if (userId !== signedIn) {
    return {
      data: null,
      error: queryError(
        '42501',
        'forbidden: ensure_wallet_account may only create your own customer_cash, tricicoin or corporate_cash account',
      ),
    };
  }
  if (!users.has(userId)) {
    return { data: null, error: queryError('23503', 'insert or update on table "wallet_accounts" violates foreign key constraint "wallet_accounts_user_id_fkey"') };
  }
  let wallet = db.wallet_accounts.find((w) => w.user_id === userId && w.account_type === type);
  if (!wallet) {
    wallet = { id: `wallet-${db.wallet_accounts.length + 1}`, user_id: userId, account_type: type, balance: 0 };
    db.wallet_accounts.push(wallet);
  }
  return { data: wallet.id, error: null };
}

function rpc(fn: string, args: Row): Promise<Result> {
  rpcCalls.push({ fn, args });
  const failure = failures[fn as Failure];
  if (failure) return Promise.resolve({ data: null, error: failure });
  if (fn === 'ensure_wallet_account') return Promise.resolve(ensureWallet(args));
  if (fn === 'register_corporate_account' && registerRpcApplied) {
    return Promise.resolve({ data: { ...serverAccount }, error: null });
  }
  if ((fn === 'submit_corporate_client_request_keyed' || fn === 'submit_corporate_client_request') && submitRpcApplied) {
    return Promise.resolve({
      data: { ...serverAccount, allowed_hours_start: args.p_hours_start, allowed_hours_end: args.p_hours_end },
      error: null,
    });
  }
  if (fn === 'get_corporate_client_request_receipt' && submitRpcApplied) {
    return Promise.resolve({ data: receiptAnswer, error: null });
  }
  const names = Object.keys(args).sort().join(', ');
  return Promise.resolve({
    data: null,
    error: queryError(
      'PGRST202',
      `Could not find the function public.${fn}(${names}) in the schema cache`,
      `Searched for the function public.${fn} with parameters ${names} or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.`,
    ),
  });
}

function insertRow(table: string, row: Row): Result {
  if (table === 'corporate_accounts') {
    if (row.created_by !== signedIn) return { data: null, error: RLS_DENIED(table) };
    const created = { id: ACCOUNT, status: 'pending', is_fleet_owner: false, created_at: serverAccount.created_at, ...row };
    db.corporate_accounts.push(created);
    return { data: [created], error: null };
  }
  if (table === 'corporate_employees') {
    const account = db.corporate_accounts.find((a) => a.id === row.corporate_account_id);
    const bootstrap =
      account?.created_by === signedIn &&
      row.user_id === signedIn &&
      row.role === 'admin' &&
      !db.corporate_employees.some((e) => e.corporate_account_id === row.corporate_account_id);
    if (!bootstrap) return { data: null, error: RLS_DENIED(table) };
    const created = { id: `employee-${db.corporate_employees.length + 1}`, is_active: true, ...row };
    db.corporate_employees.push(created);
    return { data: [created], error: null };
  }
  throw new Error(`The test double has no table ${table}`);
}

function from(table: string) {
  let write: (() => Result) | null = null;
  let returning = false;
  let updateId: unknown = null;
  const run = (): Result => {
    const failure = failures[table as Failure];
    if (failure) return { data: null, error: failure };
    if (!write) throw new Error(`the service does not read ${table}`);
    const result = write();
    // Without .select() PostgREST answers a write with no body.
    return returning || result.error ? result : { data: null, error: null };
  };
  const builder = {
    insert: (row: Row) => {
      tablesWritten.push(table);
      write = () => insertRow(table, row);
      return builder;
    },
    update: (changes: Row) => {
      tablesWritten.push(table);
      write = () => {
        const target = db.corporate_accounts.find((a) => a.id === updateId);
        if (target) Object.assign(target, changes);
        return { data: target ? [target] : [], error: null };
      };
      return builder;
    },
    eq: (_column: string, value: unknown) => {
      updateId = value;
      return builder;
    },
    select: () => {
      returning = true;
      return builder;
    },
    single: () => {
      const result = run();
      if (result.error) return Promise.resolve(result);
      const rows = result.data as Row[];
      return Promise.resolve({ data: rows[0] ?? null, error: null });
    },
    then: (resolve: (value: Result) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(run()).then(resolve, reject),
  };
  return builder;
}

// The session the client holds: signedIn, or none after a logout.
let sessionUser: string | null;
const auth = {
  getSession: () =>
    Promise.resolve({ data: { session: sessionUser ? { user: { id: sessionUser } } : null }, error: null }),
};

vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ from, rpc, auth }),
}));

// Import after the mock is set up.
import { CORPORATE_REQUEST_KEY_CONFLICT, corporateService } from '../corporate.service';

const request = { name: 'Clínica Sol', contact_phone: '+5351234567', created_by: OWNER };

// Parameter names of the latest migration that defines `fn`. PostgREST
// resolves a function by the exact set of argument names, so a key the
// migration does not declare makes the RPC look missing (PGRST202), and
// registerAccount would quietly take the non-atomic path forever.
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
  signedIn = OWNER;
  sessionUser = OWNER;
  users = new Set([OWNER]);
  db = { corporate_accounts: [], corporate_employees: [], wallet_accounts: [] };
  failures = {};
  registerRpcApplied = true;
  submitRpcApplied = true;
  rpcCalls = [];
  tablesWritten = [];
  receiptAnswer = null;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('corporateService.registerAccount with register_corporate_account (00601)', () => {
  it('creates the account, its admin row and the wallet in one server call', async () => {
    const account = await corporateService.registerAccount(request);

    expect(account).toEqual(serverAccount);
    expect(rpcCalls).toEqual([
      {
        fn: 'register_corporate_account',
        args: {
          p_created_by: OWNER,
          p_name: 'Clínica Sol',
          p_contact_phone: '+5351234567',
          p_contact_email: null,
          p_tax_id: null,
        },
      },
    ]);
    expect(tablesWritten).toEqual([]);
  });

  it('sends the argument names the migration declares', async () => {
    const declared = declaredParams('register_corporate_account');
    expect(declared).not.toHaveLength(0);

    await corporateService.registerAccount(request);

    const call = rpcCalls.find((c) => c.fn === 'register_corporate_account');
    expect(Object.keys(call?.args ?? {}).sort()).toEqual(declared);
  });

  it('surfaces a failed call without redoing the steps from the client', async () => {
    // The response may be lost after the server committed. Running the
    // client-side steps then would create a second account.
    failures.register_corporate_account = CONNECTION_LOST;

    await expect(corporateService.registerAccount(request)).rejects.toBe(CONNECTION_LOST);

    expect(rpcCalls.map((c) => c.fn)).toEqual(['register_corporate_account']);
    expect(tablesWritten).toEqual([]);
  });
});

describe('corporateService.registerAccount before 00601 is applied', () => {
  beforeEach(() => {
    registerRpcApplied = false;
  });

  it('keys the corporate wallet by the account creator, as every server path does', async () => {
    const account = await corporateService.registerAccount(request);

    expect(account).toMatchObject({ id: ACCOUNT, created_by: OWNER, status: 'pending' });
    expect(db.corporate_employees).toEqual([
      expect.objectContaining({ corporate_account_id: ACCOUNT, user_id: OWNER, role: 'admin', added_by: OWNER }),
    ]);
    expect(db.wallet_accounts).toEqual([
      expect.objectContaining({ user_id: OWNER, account_type: 'corporate_cash' }),
    ]);
  });

  it('surfaces a failed admin row instead of returning the account', async () => {
    failures.corporate_employees = CONNECTION_LOST;

    await expect(corporateService.registerAccount(request)).rejects.toBe(CONNECTION_LOST);
  });

  it('creates the wallet first, so a failed wallet step leaves no account behind', async () => {
    failures.ensure_wallet_account = CONNECTION_LOST;

    await expect(corporateService.registerAccount(request)).rejects.toBe(CONNECTION_LOST);

    expect(db.corporate_accounts).toEqual([]);
  });
});

const clientRequest = {
  ...request,
  sector: 'salud',
  employees_count_range: '1-10',
  operating_hours_start: '08:00',
  operating_hours_end: '18:00',
  preferred_payment: 'cash' as const,
  requires_invoice: true,
  comments: 'Hola',
  request_id: REQUEST_ID,
};
const requestNotes = {
  sector: 'salud',
  employees_count_range: '1-10',
  estimated_rides_per_month: null,
  preferred_payment: 'cash',
  requires_invoice: true,
  comments: 'Hola',
};

describe('corporateService.submitClientRequest with submit_corporate_client_request_keyed (00793, TG-273)', () => {
  it('registers the account and stores its details in one server call', async () => {
    const account = await corporateService.submitClientRequest(clientRequest);

    expect(account).toMatchObject({ id: ACCOUNT, created_by: OWNER, allowed_hours_start: '08:00' });
    expect(rpcCalls).toEqual([
      {
        fn: 'submit_corporate_client_request_keyed',
        args: {
          p_expected_user_id: OWNER,
          p_request_id: REQUEST_ID,
          p_name: 'Clínica Sol',
          p_contact_phone: '+5351234567',
          p_contact_email: null,
          p_tax_id: null,
          p_hours_start: '08:00',
          p_hours_end: '18:00',
          p_request: requestNotes,
        },
      },
    ]);
    expect(tablesWritten).toEqual([]);
  });

  it('sends the argument names the migration declares, and the draft owner only as a check', async () => {
    const declared = declaredParams('submit_corporate_client_request_keyed');
    expect(declared).not.toHaveLength(0);

    await corporateService.submitClientRequest(clientRequest);

    const call = rpcCalls.find((c) => c.fn === 'submit_corporate_client_request_keyed');
    expect(Object.keys(call?.args ?? {}).sort()).toEqual(declared);
    expect(call?.args).not.toHaveProperty('p_created_by');
    expect(call?.args).toMatchObject({ p_expected_user_id: OWNER });
  });

  it('sends no hours when the form has none', async () => {
    await corporateService.submitClientRequest({ ...request, request_id: REQUEST_ID });

    expect(rpcCalls[0]?.args).toMatchObject({ p_hours_start: null, p_hours_end: null });
  });

  it.each([
    ['a lost response', CONNECTION_LOST],
    ['a rolled-back details step', queryError('P0001', 'No pudimos guardar tu solicitud. Vuelve a intentarlo.', 'corporate_request_details_not_saved')],
    ['a function error that is not PostgREST missing it', queryError('42883', 'function public.something(uuid) does not exist')],
    // B2: the hours field takes free text, and Postgres quotes it back.
    ['a 22007 whose message says "could not find the function"', queryError('22007', 'invalid input syntax for type time: "could not find the function"')],
    ['a P0001 whose message says "could not find the function"', queryError('P0001', 'Could not find the function public.x in the schema cache')],
    ['a transport error whose message says "could not find the function"', queryError('', 'TypeError: could not find the function')],
    // B1: PostgREST missing the function is no reason to write another way.
    ['PostgREST missing the function (PGRST202)', queryError('PGRST202', 'Could not find the function public.submit_corporate_client_request in the schema cache')],
    ['PostgREST missing the keyed function (PGRST202)', queryError('PGRST202', 'Could not find the function public.submit_corporate_client_request_keyed in the schema cache')],
  ])('surfaces %s, with one server call and nothing else written', async (_label, failure) => {
    failures.submit_corporate_client_request_keyed = failure;

    await expect(corporateService.submitClientRequest(clientRequest)).rejects.toBe(failure);

    expect(rpcCalls.map((c) => c.fn)).toEqual(['submit_corporate_client_request_keyed']);
    expect(tablesWritten).toEqual([]);
    expect(db.corporate_accounts).toEqual([]);
  });

  it('a retry after the server lacks the function registers nothing from the client (B1)', async () => {
    submitRpcApplied = false;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(corporateService.submitClientRequest(clientRequest)).rejects.toMatchObject({ code: 'PGRST202' });
    }

    expect(rpcCalls.map((c) => c.fn)).toEqual(['submit_corporate_client_request_keyed', 'submit_corporate_client_request_keyed']);
    expect(tablesWritten).toEqual([]);
    expect(db.corporate_accounts).toEqual([]);
  });
});

describe('corporateService.submitClientRequest without a request id (forms before TG-273 part 2)', () => {
  const { request_id: _unused, ...unkeyed } = clientRequest;

  it('makes the unkeyed 00791 call, with the arguments it always sent', async () => {
    await corporateService.submitClientRequest(unkeyed);

    expect(rpcCalls).toEqual([
      {
        fn: 'submit_corporate_client_request',
        args: {
          p_expected_user_id: OWNER,
          p_name: 'Clínica Sol',
          p_contact_phone: '+5351234567',
          p_contact_email: null,
          p_tax_id: null,
          p_hours_start: '08:00',
          p_hours_end: '18:00',
          p_request: requestNotes,
        },
      },
    ]);
    const declared = declaredParams('submit_corporate_client_request');
    expect(declared).not.toHaveLength(0);
    expect(Object.keys(rpcCalls[0]?.args ?? {}).sort()).toEqual(declared);
  });

  it('still rejects a request id that is not a UUID, without a server call', async () => {
    await expect(corporateService.submitClientRequest({ ...unkeyed, request_id: 'nope' })).rejects.toMatchObject({
      details: { field: 'request_id' },
    });
    expect(rpcCalls).toEqual([]);
  });
});

describe('corporateService.submitClientRequest is bound to the user who filled it (B3)', () => {
  const OTHER = '00000000-0000-4000-8000-000000000022';

  it.each([
    ['another account is signed in', OTHER],
    ['nobody is signed in', null],
  ])('sends nothing when %s', async (_label, current) => {
    sessionUser = current;

    await expect(corporateService.submitClientRequest(clientRequest)).rejects.toMatchObject({
      code: 'CORPORATE_REQUEST_SESSION_CHANGED',
    });

    expect(rpcCalls).toEqual([]);
    expect(tablesWritten).toEqual([]);
  });

  it('reports the server refusing a different user the same way', async () => {
    failures.submit_corporate_client_request_keyed = queryError(
      '42501',
      'Tu sesión cambió mientras llenabas la solicitud. No enviamos nada.',
      'corporate_request_session_changed',
    );

    await expect(corporateService.submitClientRequest(clientRequest)).rejects.toMatchObject({
      code: 'CORPORATE_REQUEST_SESSION_CHANGED',
    });
    expect(rpcCalls).toHaveLength(1);
  });

  it('sends once when the session is the one that filled it', async () => {
    await corporateService.submitClientRequest(clientRequest);
    expect(rpcCalls.map((c) => c.fn)).toEqual(['submit_corporate_client_request_keyed']);
  });
});

describe('corporateService.submitClientRequest comment limit (R3)', () => {
  it('sends a comment at the limit', async () => {
    await corporateService.submitClientRequest({ ...clientRequest, comments: 'a'.repeat(1000) });
    expect(rpcCalls).toHaveLength(1);
  });

  it('refuses one character over without a server call', async () => {
    await expect(
      corporateService.submitClientRequest({ ...clientRequest, comments: 'a'.repeat(1001) }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(rpcCalls).toEqual([]);
  });
});

// TG-134: no company ride is paid by card (a company ride bills the
// corporate_cash wallet, 00625), so the request never stores "card" as the
// preferred payment, even when an installed build still sends it.
describe('corporateService.submitClientRequest, preferred payment (TG-134)', () => {
  function storedPayment() {
    const call = rpcCalls.find((c) => c.fn === 'submit_corporate_client_request_keyed');
    return (call?.args.p_request as Row | undefined)?.preferred_payment;
  }

  it.each(['cash', 'tricicoin', 'mixed'] as const)('stores %s', async (payment) => {
    await corporateService.submitClientRequest({ ...clientRequest, preferred_payment: payment });
    expect(storedPayment()).toBe(payment);
  });

  it.each(['card', 'stripe', ''])('stores null for %j, which an installed build can still send', async (payment) => {
    await corporateService.submitClientRequest({
      ...clientRequest,
      // @ts-expect-error not a preferred payment
      preferred_payment: payment,
    });
    expect(storedPayment()).toBeNull();
  });
});

// TG-273: one request id per logical submission, sent only to the keyed
// function. A replay is safe because the server keeps a receipt per id.
describe('corporateService.submitClientRequest request id (00793, TG-273)', () => {
  it.each([
    // No request id is the unkeyed call until TG-273 part 2 (see above).
    ['an empty request id', ''],
    ['a request id that is not a UUID', 'not-a-uuid'],
  ])('sends nothing with %s', async (_label, requestId) => {
    await expect(
      corporateService.submitClientRequest({ ...clientRequest, request_id: requestId as string }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(rpcCalls).toEqual([]);
  });

  it('sends the same request id on every retry of the same submission', async () => {
    failures.submit_corporate_client_request_keyed = CONNECTION_LOST;
    await expect(corporateService.submitClientRequest(clientRequest)).rejects.toBe(CONNECTION_LOST);
    delete failures.submit_corporate_client_request_keyed;
    await corporateService.submitClientRequest(clientRequest);
    expect(rpcCalls.map((c) => [c.fn, c.args.p_request_id])).toEqual([
      ['submit_corporate_client_request_keyed', REQUEST_ID],
      ['submit_corporate_client_request_keyed', REQUEST_ID],
    ]);
  });

  it('never calls the unkeyed 00791 function', async () => {
    failures.submit_corporate_client_request_keyed = queryError('PGRST202', 'Could not find the function');
    await expect(corporateService.submitClientRequest(clientRequest)).rejects.toMatchObject({ code: 'PGRST202' });
    expect(rpcCalls.map((c) => c.fn)).not.toContain('submit_corporate_client_request');
  });

  it('reports changed fields under a used request id with a stable code', async () => {
    failures.submit_corporate_client_request_keyed = queryError(
      'P0001',
      'Ya recibimos esta solicitud con otros datos.',
      'corporate_request_key_conflict',
    );
    await expect(corporateService.submitClientRequest(clientRequest)).rejects.toMatchObject({
      code: CORPORATE_REQUEST_KEY_CONFLICT,
    });
  });
});

describe('corporateService.findClientRequestByKey (00793, TG-273)', () => {
  it('returns the account a request id produced', async () => {
    receiptAnswer = { account_id: ACCOUNT, status: 'rejected', name: 'Acme' };
    await expect(corporateService.findClientRequestByKey(REQUEST_ID)).resolves.toEqual({
      account_id: ACCOUNT,
      status: 'rejected',
      name: 'Acme',
    });
    expect(rpcCalls).toEqual([{ fn: 'get_corporate_client_request_receipt', args: { p_request_id: REQUEST_ID } }]);
  });

  it('returns null when the id produced nothing', async () => {
    await expect(corporateService.findClientRequestByKey(REQUEST_ID)).resolves.toBeNull();
  });

  it('throws when the lookup cannot answer, so the form keeps the id', async () => {
    failures.get_corporate_client_request_receipt = CONNECTION_LOST;
    await expect(corporateService.findClientRequestByKey(REQUEST_ID)).rejects.toBe(CONNECTION_LOST);
  });
});
