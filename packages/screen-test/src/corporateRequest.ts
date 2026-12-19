// TG-273. Fake HTTP backend for the company request forms.
//
// - submit_corporate_client_request (00791) has no replay key: every accepted
//   call commits one more synthetic account, which is how a lost response
//   used to become a second company.
// - submit_corporate_client_request_keyed (00793) keeps one receipt per
//   (owner, request id). A replay with the same fields returns the original
//   account; changed fields get the stable conflict code the server raises.
// - get_corporate_client_request_receipt (00793) answers the owner-only
//   lookup a remounted form makes before offering the form again.
//
// This fixture does not run SQL, authorization or locking: the rehearsal in
// supabase/tests/00793/ covers those. Payloads are compared byte for byte,
// which is enough for synthetic retries that send identical fields.
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from './fakeSupabase';

export const companyApplicant = '00000000-0000-4000-8000-000000000273';
export const companyRequestPath = '/rest/v1/rpc/submit_corporate_client_request';
export const companyKeyedRequestPath = '/rest/v1/rpc/submit_corporate_client_request_keyed';
export const companyReceiptPath = '/rest/v1/rpc/get_corporate_client_request_receipt';

export interface CompanyRequestServerOptions {
  /** The keyed function answers PGRST202, as before 00793 is applied. */
  keyedUnavailable?: boolean;
}

/** A gate a test opens when it wants a held answer to arrive. */
export interface Gate {
  wait(): Promise<void>;
  open(): void;
}

export function gate(): Gate {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => { release = resolve; });
  return { wait: () => opened, open: () => release() };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function companyRequestServer(loss: 'before' | 'after' | 'none', options: CompanyRequestServerOptions = {}) {
  const backend = installFakeSupabase();
  const committed: string[] = [];
  const receipts = new Map<string, { id: string; payload: string }>();
  // What the server has for each committed account: its name and status.
  const accounts = new Map<string, { name: string; status: string; owner: string }>();
  let attempts = 0;
  // Tests set these to hold an answer until they open the gate.
  const holds: { submit: Gate | null; lookup: Gate | null } = { submit: null, lookup: null };
  // The status read of the profile pages (corporate_accounts): 'empty' answers
  // no row, 'rows' the owner's committed accounts.
  const statusReads = { mode: 'empty' as 'empty' | 'rows' };
  const account = (id: string, owner: string) => {
    const stored = accounts.get(id);
    return { id, name: stored?.name ?? 'Empresa de prueba', status: stored?.status ?? 'pending', created_by: owner };
  };
  const commit = (owner: string, name: string | undefined) => {
    const id = 'synthetic-company-' + (committed.length + 1);
    committed.push(id);
    accounts.set(id, { name: name ?? 'Empresa de prueba', status: 'pending', owner });
    return id;
  };
  const interrupt = (stage: 'before' | 'after') => {
    if (attempts === 1 && loss === stage) {
      throw new TypeError(stage === 'before' ? 'Request interrupted' : 'Response interrupted after commit');
    }
  };

  backend.onPath('/rest/v1/', emptyRestResponse);
  // 00791: no key, a new account on every accepted call.
  backend.onPath(companyRequestPath, req => {
    attempts += 1;
    interrupt('before');
    const body = req.body as { p_expected_user_id: string; p_name?: string };
    const id = commit(body.p_expected_user_id, body.p_name);
    interrupt('after');
    return json(account(id, body.p_expected_user_id));
  });
  // 00793: one receipt per owner and request id.
  backend.onPath(companyKeyedRequestPath, async req => {
    if (holds.submit) await holds.submit.wait();
    if (options.keyedUnavailable) {
      return json({ code: 'PGRST202', message: 'Could not find the function', details: null, hint: null }, { status: 404 });
    }
    attempts += 1;
    interrupt('before');
    const body = req.body as { p_expected_user_id: string; p_request_id?: string; p_name?: string };
    if (!body.p_request_id || !UUID_RE.test(body.p_request_id)) {
      return json({ code: '22023', message: 'Missing request id', details: 'corporate_request_key_missing', hint: null }, { status: 400 });
    }
    const key = body.p_expected_user_id + '/' + body.p_request_id;
    const { p_request_id: _key, ...fields } = body;
    const payload = JSON.stringify(fields);
    const receipt = receipts.get(key);
    if (receipt) {
      if (receipt.payload !== payload) {
        return json({
          code: 'P0001',
          message: 'Ya recibimos esta solicitud con otros datos.',
          details: 'corporate_request_key_conflict',
          hint: null,
        }, { status: 400 });
      }
      return json(account(receipt.id, body.p_expected_user_id));
    }
    const id = commit(body.p_expected_user_id, body.p_name);
    receipts.set(key, { id, payload });
    interrupt('after');
    return json(account(id, body.p_expected_user_id));
  });
  backend.onPath(companyReceiptPath, async req => {
    if (holds.lookup) await holds.lookup.wait();
    const body = req.body as { p_request_id?: string };
    const auth = req.headers.authorization ?? '';
    // The fake session is one user at a time: the receipt is the signed-in
    // user's only when the key was stored under that user.
    for (const [key, receipt] of receipts) {
      const [owner, requestId] = key.split('/');
      if (requestId === body.p_request_id && auth.length > 0 && currentOwner === owner) {
        const stored = accounts.get(receipt.id);
        return json({ account_id: receipt.id, status: stored?.status ?? 'pending', name: stored?.name ?? null });
      }
    }
    return json(null);
  });

  backend.onPath('/rest/v1/corporate_accounts', req => {
    if (statusReads.mode === 'empty' || req.method !== 'GET') return emptyRestResponse(req);
    const rows = [...accounts.entries()]
      .filter(([, a]) => a.owner === currentOwner)
      .map(([id, a]) => ({ id, name: a.name, status: a.status, created_by: a.owner, is_fleet_owner: false, contact_phone: '+5350000273' }))
      .reverse();
    return restRowsResponse(req, rows);
  });

  let currentOwner = companyApplicant;
  const signIn = backend.signIn.bind(backend);
  backend.signIn = async (user) => {
    currentOwner = user.id;
    return signIn(user);
  };
  await backend.signIn({ id: companyApplicant });

  const submissions = () => backend.requests.filter(req => req.path.startsWith(companyRequestPath));
  const lookups = () => backend.requests.filter(req => req.path.startsWith(companyReceiptPath));
  const writes = () => backend.requests.filter(req =>
    req.path.startsWith('/rest/v1/') && !['GET', 'HEAD'].includes(req.method) && !req.path.startsWith(companyReceiptPath));
  const requestKeys = () => submissions().map(req => (req.body as { p_request_id?: string }).p_request_id);
  const setStatus = (id: string, status: string) => {
    const stored = accounts.get(id);
    if (stored) stored.status = status;
  };
  const nameOf = (id: string) => accounts.get(id)?.name ?? null;
  return { backend, committed, receipts, submissions, lookups, writes, requestKeys, holds, statusReads, setStatus, nameOf };
}
