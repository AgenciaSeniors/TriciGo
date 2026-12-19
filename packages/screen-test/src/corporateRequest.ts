// TG-273. The current 00791 request has no replay key. The optional key
// below models the proposed contract for comparison on the same fake HTTP
// transport. This fixture does not simulate SQL, authentication or locking.
import { emptyRestResponse, installFakeSupabase, json } from './fakeSupabase';

export const companyApplicant = '00000000-0000-4000-8000-000000000273';
export const companyRequestPath = '/rest/v1/rpc/submit_corporate_client_request';

export async function companyRequestServer(loss: 'before' | 'after') {
  const backend = installFakeSupabase();
  const committed: string[] = [];
  const receipts = new Map<string, { id: string; payload: string }>();
  let attempts = 0;
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath(companyRequestPath, req => {
    attempts += 1;
    if (attempts === 1 && loss === 'before') throw new TypeError('Request interrupted');
    const body = req.body as { p_expected_user_id: string; p_request_id?: string };
    const key = body.p_request_id && body.p_expected_user_id + '/' + body.p_request_id;
    const response = (id: string) => json({
      id, name: 'Empresa de prueba', status: 'pending', created_by: body.p_expected_user_id,
    });
    // Test retries keep byte-identical fields. Real payload comparison needs
    // server-side canonicalization, including nulls and normalized phone.
    const payload = JSON.stringify(body);
    const receipt = key ? receipts.get(key) : undefined;
    if (receipt) {
      if (receipt.payload !== payload) return json({ message: 'Request changed' }, { status: 409 });
      return response(receipt.id);
    }
    const id = 'synthetic-company-' + (committed.length + 1);
    if (key) receipts.set(key, { id, payload });
    committed.push(id);
    if (attempts === 1) throw new TypeError('Response interrupted after commit');
    return response(id);
  });
  await backend.signIn({ id: companyApplicant });
  const submissions = () => backend.requests.filter(req => req.path.startsWith(companyRequestPath));
  const writes = () => backend.requests.filter(req =>
    req.path.startsWith('/rest/v1/') && !['GET', 'HEAD'].includes(req.method));
  return { backend, committed, submissions, writes };
}
