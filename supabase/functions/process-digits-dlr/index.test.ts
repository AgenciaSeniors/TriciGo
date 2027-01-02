import { createHmac } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendSmsViaDigits } from '../_shared/digits.ts';

// Runs the real process-digits-dlr handler (TG-152, 00869). Replaced: supabase-js with a client that
// records the calls to apply_digits_sms_receipt, and Deno. What the function decides with each receipt
// is checked in supabase/tests/00869, on a real database.
const db = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  answers: [] as Array<{ data: unknown; error: null | { code: string; message: string } } | 'throws'>,
  /** Set by a test that keeps its own rows. */
  apply: null as null | ((id: string) => { data: unknown; error: null }),
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    rpc: (fn: string, args: Record<string, unknown>) => {
      const answer = async () => {
        // What happens with a code that could not be delivered is in rescue.test.ts.
        if (fn === 'claim_login_code_rescue') return { data: { claimed: false, reason: 'not_a_failed_code' }, error: null };
        if (fn !== 'apply_digits_sms_receipt') throw new Error(`unexpected ${fn}`);
        db.calls.push(args);
        if (db.apply) return db.apply(args.p_message_id as string);
        const next = db.answers.shift() ?? { data: { outcome: 'advanced', status: 'delivered' }, error: null };
        if (next === 'throws') throw new TypeError('the client broke');
        return next;
      };
      return { abortSignal: answer };
    },
  }),
}));

// Built here: the secret of the portal is 64 hexadecimal characters used as text.
const SECRET = 'a1'.repeat(32);
const env: Record<string, string | undefined> = {};
let handler: (req: Request) => Promise<Response>;
const PHONE = '+5355512345';
const ID = '0f8b1c2d-3e4f-4a5b-8c6d-7e8f90a1b2c3';
const receipt = (over: Record<string, unknown> = {}) => ({
  messageId: ID, reference: 'tg-1', phone: PHONE, status: 2, statusText: 'Delivered', reason: null,
  segments: 1, price: 0.01, date: '2026-12-26T19:00:02.1234567Z', ...over,
});
const sign = (body: string | Buffer, key: string | Buffer = SECRET) => createHmac('sha256', key).update(body).digest('base64');
const post = (body: string | Buffer, signature: string | null = sign(body)) =>
  handler(new Request('https://x.test/process-digits-dlr', {
    method: 'POST', body: body as BodyInit, headers: { 'content-type': 'application/json', ...(signature === null ? {} : { 'X-Signature': signature }) },
  }));

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (k: string) => env[k] }, serve: (h: typeof handler) => { handler = h; } });
  await import('./index.ts');
});
const logs: string[] = [];
beforeEach(() => {
  Object.assign(env, {
    SUPABASE_URL: 'https://example.supabase.co', DIGITS_WEBHOOK_SECRET: SECRET,
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }),
  });
  db.calls = []; db.answers = []; db.apply = null; logs.length = 0;
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => { logs.push(a.join(' ')); });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); expect(logs.join('\n')).not.toMatch(/55512345/); });

describe('process-digits-dlr', () => {
  it('stores a signed receipt, without the phone', async () => {
    // The + comes escaped in their JSON.
    const res = await post(JSON.stringify(receipt()).replace('+53', '\\u002B53'));
    expect(res.status).toBe(200);
    expect(db.calls).toEqual([{
      p_message_id: ID, p_status: 2, p_date: '2026-12-26T19:00:02.123456700Z',
      p_receipt: { status: 2, statusText: 'Delivered', reason: null, reference: 'tg-1', segments: 1, price: 0.01 },
    }]);
  });

  it('takes the example of their documentation, byte for byte', async () => {
    env.DIGITS_WEBHOOK_SECRET = Array.from({ length: 64 }, (_, i) => (i % 16).toString(16)).join(''); // 0 to f, four times
    const example = String.raw`{"messageId":"3fa85f64-5717-4562-b3fc-2c963f66afa6","reference":"login-8842","phone":"\u002B34600123456","status":2,"statusText":"Delivered","reason":"TEXT_DELIVERED","segments":1,"price":0.065,"date":"2026-11-14T10:05:03.4815162Z"}`;
    expect(example).toHaveLength(232);
    const theirs = '+2cU69DEwNonQFy1F1hBY8FhJyxMnxgTxQFEWxRkxqk=';
    expect((await post(example, theirs)).status).toBe(200);
    expect(db.calls[0]).toMatchObject({ p_message_id: '3fa85f64-5717-4562-b3fc-2c963f66afa6', p_status: 2, p_date: '2026-11-14T10:05:03.481516200Z' });
    expect((await post(example.replace('0.065', '0.066'), theirs)).status).toBe(401);
  });

  it.each([
    ['no signature', (b: string) => [b, null]],
    ['an empty one', (b: string) => [b, '']],
    ['another secret', (b: string) => [b, sign(b, 'b2'.repeat(32))]],
    ['the secret decoded from hexadecimal', (b: string) => [b, sign(b, Buffer.from(SECRET, 'hex'))]],
    ['a body changed after signing', (b: string) => [b.replace('"status":2', '"status":6'), sign(b)]],
    ['a longer text that starts with the signature', (b: string) => [b, `${sign(b)}AAAA`]],
    ['only its first half', (b: string) => [b, sign(b).slice(0, 22)]],
  ] as Array<[string, (b: string) => [string, string | null]]>)('refuses %s, for good, and stores nothing', async (_name, forge) => {
    expect((await post(...forge(JSON.stringify(receipt())))).status).toBe(401);
    expect(db.calls).toEqual([]);
  });

  it('checks the bytes that came: a BOM and bytes that are not UTF-8', async () => {
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(receipt()))]);
    expect((await post(bom, sign(bom.subarray(3)))).status).toBe(401);
    const bad = Buffer.concat([Buffer.from(JSON.stringify(receipt())), Buffer.from([0xff])]);
    expect((await post(bad)).status).toBe(401);
    expect(db.calls).toEqual([]);
  });

  it('without its secret it asks to be called again', async () => {
    env.DIGITS_WEBHOOK_SECRET = undefined;
    expect((await post(JSON.stringify(receipt()))).status).toBe(503);
    expect(db.calls).toEqual([]);
  });

  it.each([
    ['not JSON', `phone ${PHONE}`], ['null', 'null'], ['no message id', JSON.stringify(receipt({ messageId: undefined }))],
    ['a status in words', JSON.stringify(receipt({ status: 'Delivered' }))], ['no status', JSON.stringify(receipt({ status: undefined }))],
  ])('answers 400 to %s', async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(db.calls).toEqual([]);
  });

  it('answers 405 to a GET and 413 to a huge body', async () => {
    expect((await handler(new Request('https://x.test/'))).status).toBe(405);
    expect((await post(JSON.stringify(receipt({ reason: 'x'.repeat(20_000) })))).status).toBe(413);
  });

  it.each([
    ['2026-12-26T19:00:02', '2026-12-26T19:00:02.000000000Z'], ['2026-12-26T15:00:02.5-04:00', '2026-12-26T19:00:02.500000000Z'],
    ['26/12/2026', null], ['2026-13-40T19:00:02Z', null], [undefined, null],
  ])('reads the date %s as %s', async (date, want) => {
    expect((await post(JSON.stringify(receipt({ date })))).status).toBe(200);
    expect(db.calls[0]!.p_date).toBe(want);
  });

  const noRow = { data: { outcome: 'no_row' }, error: null };
  it('looks again when the receipt came before the row of the send, and lets go one that is not ours', async () => {
    vi.useFakeTimers();
    db.answers = [noRow, { data: { outcome: 'advanced', status: 'delivered' }, error: null }];
    const first = post(JSON.stringify(receipt()));
    await vi.waitFor(() => expect(db.calls).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await first).status).toBe(200);
    expect(db.calls).toHaveLength(2);

    db.answers = [noRow, noRow];
    const guest = post(JSON.stringify(receipt()));
    await vi.waitFor(() => expect(db.calls).toHaveLength(3));
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await guest).status).toBe(200);
    expect(db.calls).toHaveLength(4);
  });

  // The two real ends: the sender writes its row late, and Digits calls 1, 2 and 4 seconds after each 5xx.
  it.each([
    ['a returned text whose row took 2.6 s', 6, 2_600, true, [503, 200], 'un_delivered'],
    ['a delivered text whose row took 11 s', 2, 11_000, true, [503, 503, 503, 200], 'delivered'],
    ['the text of a guest ride, which leaves no row', 2, 0, false, [200], undefined],
  ] as const)('%s', async (_name, status, delay, tracked, want, stored) => {
    // setImmediate stays real: signing is real work and takes what it takes. The clock moves only while
    // the webhook is waiting, so the times below are exact on any machine.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const turn = () => new Promise((resolve) => setImmediate(resolve));
    Object.assign(env, { DIGITS_PUBLIC_KEY: 'public', DIGITS_SECRET_KEY: 'c3'.repeat(16) });
    const rows = new Map<string, string>();
    let reference = '';
    let inserting = false;
    let looks = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      reference = JSON.parse(String(init!.body)).reference;
      return new Response(JSON.stringify({ success: true, data: { id: ID } }), { status: 200 });
    });
    const tracker = { from: () => ({ insert: (row: { request_id: string; status: string }) => new Promise((resolve) => {
      inserting = true;
      setTimeout(() => { rows.set(row.request_id, row.status); resolve({ error: null }); }, delay);
    }) }) };
    const sending = sendSmsViaDigits({ phone: PHONE, body: 'x' }, tracked ? { tracker: tracker as never } : {});
    while (!reference || inserting !== tracked) await turn();
    db.apply = (id) => {
      looks++;
      if (!rows.has(id)) return noRow;
      rows.set(id, status === 6 ? 'un_delivered' : 'delivered');
      return { data: { outcome: 'advanced', status: rows.get(id) }, error: null };
    };
    const got: number[] = [];
    for (const pause of [0, 1_000, 2_000, 4_000]) {
      await vi.advanceTimersByTimeAsync(pause);
      let answered = 0;
      void post(JSON.stringify(receipt({ reference, status }))).then((res) => { answered = res.status; });
      for (let seen = looks; !answered;) {
        await turn();
        if (looks === seen) continue;
        seen = looks;
        await turn(); // it has answered, or set the timer of its second look
        if (!answered) await vi.advanceTimersByTimeAsync(2_000);
      }
      got.push(answered);
      if (answered === 200) break;
    }
    await vi.advanceTimersByTimeAsync(10_000);
    await sending;
    expect(got).toEqual(want);
    expect(rows.get(ID)).toBe(stored);
  });

  it.each([PHONE, '55512345', '+53 555 12345', '(+53) 5551-2345'])('keeps the phone written as %s out of what it stores', async (written) => {
    await post(JSON.stringify(receipt({ statusText: `To ${written}`, reason: `Invalid recipient ${written}`, reference: written })));
    expect(JSON.stringify(db.calls).replace(/\D/g, '')).not.toContain('55512345');
    expect(db.calls[0]!.p_receipt).toMatchObject({ reason: expect.stringMatching(/^Invalid recipient \(?\[number\]$/) });
  });

  it.each([
    ['an error', { data: null, error: { code: 'PGRST202', message: `no function for ${PHONE}` } }],
    ['no outcome', { data: null, error: null }], ['a client that throws', 'throws' as const],
  ])('answers 500 with %s, so Digits sends it again', async (_name, answer) => {
    db.answers = [answer];
    expect((await post(JSON.stringify(receipt()))).status).toBe(500);
  });

  it('does not print an id that could be a phone', async () => {
    await post(JSON.stringify(receipt({ messageId: PHONE })));
    expect(logs.join('\n')).toContain('[other id]');
  });
});
