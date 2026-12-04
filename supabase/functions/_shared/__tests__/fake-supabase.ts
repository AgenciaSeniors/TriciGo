// In-memory supabase-js boundary for Edge Function handler tests. Test-only: no index.ts imports it,
// so it is never deployed. Filters are evaluated, writes persist, and every query is recorded so an
// incorrect account or filter cannot silently pass.
export type Row = Record<string, unknown>;
export type Query = { table: string; op: string; values?: Row; filters: [string, unknown][]; columns?: string };
export function fakeClient(state: {
  tables: Record<string, Row[]>;
  queries: Query[];
  rpc: (name: string, args?: Row) => Promise<unknown>;
  getUser: (token: string) => Promise<unknown>;
  upload: (...args: unknown[]) => Promise<unknown>;
}) {
  return {
    auth: { getUser: state.getUser },
    rpc: state.rpc,
    storage: { from: (bucket: string) => ({ upload: (...args: unknown[]) => state.upload(bucket, ...args) }) },
    from: (table: string) => {
      if (!(table in state.tables)) throw new Error(`Unexpected table: ${table}`);
      const query: Query = { table, op: 'select', filters: [] };
      state.queries.push(query);
      const matches = (row: Row) => query.filters.every(([key, value]) =>
        Array.isArray(value) ? value.includes(row[key]) : row[key] === value);
      const run = () => {
        const rows = state.tables[table];
        if (query.op === 'insert') {
          const row = { id: `${table}-1`, ...query.values };
          rows.push(row);
          return [row];
        }
        const hits = rows.filter(matches);
        if (query.op === 'update') hits.forEach(row => Object.assign(row, query.values));
        return hits.map(row => ({ ...row }));
      };
      const q = {
        select: (columns?: string) => { query.columns = columns; return q; },
        eq: (key: string, value: unknown) => { query.filters.push([key, value]); return q; },
        in: (key: string, values: unknown[]) => { query.filters.push([key, values]); return q; },
        limit: () => q,
        insert: (values: Row) => { query.op = 'insert'; query.values = values; return q; },
        update: (values: Row) => { query.op = 'update'; query.values = values; return q; },
        single: async () => ({ data: run()[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        then: (ok: (value: unknown) => unknown, fail: (error: unknown) => unknown) =>
          Promise.resolve({ data: run(), error: null }).then(ok, fail),
      };
      return q;
    },
  };
}
