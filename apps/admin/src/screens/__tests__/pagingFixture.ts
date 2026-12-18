import type { FakeRequest, FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { json } from '@tricigo/screen-test/fakeSupabase';

type Row = Record<string, unknown>;
export const at = '2026-01-10T12:00:00Z';
export const id = (n: number) => String(n).padStart(4, '0');
export const params = (req: FakeRequest) => new URL(req.path, 'https://screen-test.invalid').searchParams;
export function countResponse(count: number) {
  return new Response(null, { headers: { 'Content-Range': '*/' + count } });
}

// Apply the predicates used by these fixtures before sorting and slicing the parent rows.
export function serve(backend: FakeSupabase, table: string, rows: Row[],
  override?: (req: FakeRequest, matches: Row[]) => Response | Promise<Response> | undefined) {
  const calls: FakeRequest[] = [];
  backend.onPath('/rest/v1/' + table, req => {
    calls.push(req);
    const query = params(req);
    let matches = rows.slice();
    for (const [key, filter] of query) {
      // A dotted key filters an embedded row (user.is_test, TG-143).
      const at = (r: Row) => key.split('.').reduce<unknown>((v, k) => (v as Row | null | undefined)?.[k], r);
      if (filter.startsWith('eq.')) matches = matches.filter(r => String(at(r)) === filter.slice(3));
      if (filter.startsWith('gte.')) matches = matches.filter(r => String(r[key] ?? '') >= filter.slice(4));
      if (filter.startsWith('lt.')) matches = matches.filter(r => String(r[key]) < filter.slice(3));
      if (filter === 'is.null') matches = matches.filter(r => r[key] == null);
      if (filter === 'not.is.null') matches = matches.filter(r => r[key] != null);
      if (filter === '(reversed_at.not.is.null,kind.eq.gift_reversal)') {
        matches = matches.filter(r => r.reversed_at != null || r.kind === 'gift_reversal');
      }
      if (key === 'or' && filter.includes('receipt_no.ilike')) {
        const term = filter.split('%')[1];
        matches = matches.filter(r => String(r.receipt_no).includes(term!) || String(r.stripe_payment_intent_id).includes(term!));
      }
    }
    const custom = override?.(req, matches);
    if (custom) return custom;
    if (req.method === 'HEAD') return countResponse(matches.length);
    const order = query.get('order')?.split(',') ?? [];
    for (const item of order.reverse()) {
      const [column, direction] = item.split('.');
      matches.sort((left, right) => {
        const x = left[column!] as string | number;
        const y = right[column!] as string | number;
        return (x === y ? 0 : x < y ? -1 : 1) * (direction === 'asc' ? 1 : -1);
      });
    }
    const offset = Number(query.get('offset'));
    const limit = Number(query.get('limit') ?? matches.length);
    return json(matches.slice(offset, offset + limit), { headers: { 'Content-Range': '*/' + matches.length } });
  });
  return {
    calls,
    heads: () => calls.filter(r => r.method === 'HEAD'),
    lastPage: () => params(calls.filter(r => r.method === 'GET' && params(r).get('limit') !== '1000').at(-1)!),
  };
}

export function deferred() {
  let release!: (value: Response) => void;
  const promise = new Promise<Response>(resolve => { release = resolve; });
  return { promise, release };
}
