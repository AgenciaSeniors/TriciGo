import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendSmsViaD7 } from './d7';
import { sendSmsViaDigits } from './digits';

// The row that the two real clients leave in sms_deliveries when the table does not take it at the first try:
// a receipt of D7 was there before, or the column of 00887 is not. What the database does with that row
// afterwards is in supabase/tests/00887 (H).
const PHONE = '+5355512345';
const codeRef = { id: '7d4b64a3-d00e-4d06-98cc-08df63d3b0d2', expires_at: '2027-01-02T14:00:00.000Z' };
type Write = { insert?: Record<string, unknown>; update?: Record<string, unknown>; where?: unknown[][] };
let writes: Write[];
let errors: string[];
/** sms_deliveries answering each write, in order, with one of these codes of error, or well. */
const table = (...codes: Array<string | null>) => {
  const answer = async () => {
    const code = codes.shift() ?? null;
    return { data: null, error: code ? { code, message: 'the message of the database', details: `Key (recipient)=(${PHONE})` } : null };
  };
  return {
    from: (name: string) => {
      expect(name).toBe('sms_deliveries');
      return {
        insert: (row: Record<string, unknown>) => { writes.push({ insert: row }); return answer(); },
        update: (row: Record<string, unknown>) => {
          const where: unknown[][] = [];
          writes.push({ update: row, where });
          const q = {
            eq: (c: string, v: unknown) => { where.push(['eq', c, v]); return q; },
            is: (c: string, v: unknown) => { where.push(['is', c, v]); return q; },
            then: (ok: (a: unknown) => unknown, bad?: (e: unknown) => unknown) => answer().then(ok, bad),
          };
          return q;
        },
      };
    },
  } as never;
};
const env: Record<string, string> = { D7_API_TOKEN: 'd7-test', DIGITS_PUBLIC_KEY: 'public', DIGITS_SECRET_KEY: 'c3'.repeat(16) };
beforeEach(() => {
  writes = []; errors = [];
  vi.stubGlobal('Deno', { env: { get: (k: string) => env[k] } });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => new Response(JSON.stringify(
    String(url).includes('d7networks') ? { request_id: 'sms-1' } : { success: true, data: { id: 'sms-1' } }), { status: 200 }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errors.push(a.join(' ')); });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); expect(errors.join('\n')).not.toContain('55512345'); });

const clients = [
  ['d7', (tracker: never, ref?: typeof codeRef) => sendSmsViaD7(PHONE, 'hola', { tracker, codeRef: ref })],
  ['digits', (tracker: never, ref?: typeof codeRef) => sendSmsViaDigits({ phone: PHONE, body: 'hola', code: '482915', codeRef: ref }, { tracker })],
] as const;

describe.each(clients)('the row of an SMS of %s', (provider, send) => {
  it('is one write when nothing is in the way', async () => {
    expect(await send(table(), codeRef)).toMatchObject({ ok: true, requestId: 'sms-1' });
    expect(writes).toEqual([{ insert: expect.objectContaining({ request_id: 'sms-1', provider, status: 'sent', code_ref: codeRef }) }]);
    expect(errors).toEqual([]);
  });

  it('says its code although a receipt made the row before, and leaves the rest of it alone', async () => {
    expect((await send(table('23505'), codeRef)).ok).toBe(true);
    expect(writes.slice(1)).toEqual([{
      update: { code_ref: codeRef, recipient: PHONE },
      where: [['eq', 'request_id', 'sms-1'], ['is', 'code_ref', null]],
    }]);
    expect(errors).toEqual([]);
  });

  // PGRST204 is what the API answers for a column that it does not know; 42703, what the database does.
  it.each(['PGRST204', '42703'])('is written as before when the column is not there (%s), and the log says that there is no rescue', async (code) => {
    expect((await send(table(code), codeRef)).ok).toBe(true);
    expect(writes).toHaveLength(2);
    expect(writes[1]!.insert).toMatchObject({ request_id: 'sms-1', recipient: PHONE, provider, status: 'sent' });
    expect(writes[1]!.insert).not.toHaveProperty('code_ref');
    expect(errors).toEqual([expect.stringContaining('00887')]);
  });

  it('of anything that is not a code is tried once', async () => {
    await send(table('23505'));
    expect(writes).toHaveLength(1);
    expect(writes[0]!.insert).not.toHaveProperty('code_ref');
    expect(errors).toEqual([expect.stringContaining('23505')]);
  });

  it.each([['any other error', ['57014']], ['an error also in the second try', ['23505', '57014']]])('that cannot be written does not turn the send into a failure: %s', async (_why, codes) => {
    expect((await send(table(...codes), codeRef)).ok).toBe(true);
    expect(errors).toEqual([expect.stringContaining('57014')]);
  });
});
