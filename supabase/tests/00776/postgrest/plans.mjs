// EXPLAIN (ANALYZE, BUFFERS) of the exact URLs the services sent (from results.json), asked to
// PostgREST itself (db-plan-enabled): the row fetch (GET with offset/limit) and the count (the HEAD
// URL, sent as GET with Prefer: count=exact, because a HEAD response has no body), as the admin.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const BASE = process.env.REHEARSAL_URL ?? 'http://127.0.0.1:3901';
const SECRET = process.env.REHEARSAL_JWT_SECRET ?? `rehearsal-${'x'.repeat(40)}`;
const ADMIN = 'a0000000-0000-4000-8000-0000000000a1';
const b64 = v => Buffer.from(JSON.stringify(v)).toString('base64url');
const head = b64({ alg: 'HS256', typ: 'JWT' });
const body = b64({ sub: ADMIN, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 });
const token = `${head}.${body}.${createHmac('sha256', SECRET).update(`${head}.${body}`).digest('base64url')}`;

const results = JSON.parse(readFileSync(new URL('./results.json', import.meta.url), 'utf8'));
const pick = (kase, list, input) => results.find(r => r.case === kase && r.list === list && r.caller === 'admin' && r.input.startsWith(input));
const targets = [
  ['users search "masa" (1,100 matches)', pick('BROAD', 'users', '{"search":"masa"')],
  ['users search "Ronda" page 1', pick('R4', 'users', '{"search":"Ronda"')],
  ['rides search "Masa Persona" (both parties, 1,100 matches)', pick('BROAD', 'rides', '{"search":"Masa Persona"}')],
  ['rides search "Luz" (both parties)', pick('R1', 'rides', '{"search":"Luz"}')],
  ['rides search "55550100" (phone + code arm)', pick('R2', 'rides', '{"search":"55550100"}')],
];

let failed = false;
for (const [label, row] of targets) {
  if (!row) { console.log(`## ${label}\nno recorded request\n`); failed = true; continue; }
  for (const ex of row.exchanges) {
    const kind = ex.method === 'HEAD' ? 'count (HEAD URL, Prefer: count=exact)' : 'row fetch (GET)';
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.pgrst.plan+text; options=analyze|buffers',
      ...(ex.method === 'HEAD' ? { Prefer: 'count=exact' } : {}),
    };
    const t0 = performance.now();
    const res = await fetch(BASE + ex.rawUrl, { headers });
    const text = await res.text();
    const ms = (performance.now() - t0).toFixed(1);
    console.log(`## ${label}: ${kind}\n${ex.method} ${ex.url}\nHTTP ${res.status}, round trip ${ms} ms\n${text}\n`);
    if (res.status !== 200) failed = true;
  }
}
process.exit(failed ? 1 : 0);
