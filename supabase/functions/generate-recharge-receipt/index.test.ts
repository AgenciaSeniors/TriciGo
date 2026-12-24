import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeClient, type Query, type Row } from '../_shared/__tests__/fake-supabase';

// Exercise the real receipt, storage and email flow; only remote PDF primitives
// are replaced. This checks delivery and idempotency, not PDF layout/rendering.
vi.mock('https://esm.sh/pdf-lib@1.17.1?target=deno', () => ({
  PDFDocument: { create: async () => ({
    addPage: () => ({ drawText(t: string, o: { x: number; size: number }) { db.drawn.push(t); db.placed.push({ text: t, x: o.x, size: o.size }); }, drawRectangle() {}, drawLine() {}, drawImage() {} }),
    // Like pdf-lib's standard fonts: the measure subtracts the kerning of each pair, the drawing does not.
    embedFont: async () => ({ widthOfTextAtSize: (text: string, size: number) => glyphs(text, size) - (text.length - 1) * size * 0.02 }),
    save: async () => new Uint8Array([37, 80, 68, 70]),
  }) },
  rgb: (r: number, g: number, b: number) => ({ r, g, b }),
  StandardFonts: { Helvetica: 'Helvetica', HelveticaBold: 'HelveticaBold' },
}));
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, queries: [] as Query[], rpc: vi.fn(), getUser: vi.fn(), upload: vi.fn(), drawn: [] as string[], placed: [] as { text: string; x: number; size: number }[] }));
/** The width a text takes on the page: every letter whole. */
const glyphs = vi.hoisted(() => (text: string, size: number) => text.length * size / 2);
const limiter = vi.hoisted(() => ({ rateLimit: vi.fn(), rateLimitResponse: () => Response.json({ error: 'Too many requests. Try again later.' }, { status: 429 }) }));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({ createClient: () => fakeClient(db) }));
vi.mock('../_shared/rate-limiter.ts', () => limiter);
const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const NOW = new Date('2026-12-04T12:00:00Z');
const RECEIPT = 'TG-2026-000001';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
  RESEND_API_KEY: 're_test_not_a_key', ADMIN_RECEIPT_EMAIL: 'admin@example.com',
};
let handler: (req: Request) => Promise<Response>;
const unexpected: string[] = [];
const net = vi.fn(async (input: unknown, _init?: RequestInit) => {
  const url = String(input);
  if (url === 'https://tricigo.com/logo-wordmark.png') return new Response('', { status: 404 });
  if (url === 'https://api.resend.com/emails') return Response.json({ id: 'test-email-1' });
  unexpected.push(url); throw new Error(`Unexpected fetch: ${url}`);
});
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (key: string) => env[key] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', net);
  await import('./index.ts');
});
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  db.queries = [];
  db.drawn = [];
  db.placed = [];
  db.tables = {
    payment_intents: [{ id: 'intent-1', user_id: 'user-1', amount_usd: 25, fee_usd: 0.75, amount_cup: 10000, exchange_rate: 400,
      status: 'completed', payment_provider: 'netopia', stripe_payment_intent_id: 'ntp-test-1', paid_at: NOW.toISOString(), created_at: NOW.toISOString(), card_brand: 'visa', card_last4: '1234', metadata: null }],
    users: [{ id: 'user-1', full_name: 'Ana Test', email: 'unproven@example.com', phone: '+5355550101' }],
    wallet_receipts: [],
  };
  db.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name === 'mailable_user_emails') return { data: [{ user_id: 'user-1', email: 'proven@example.com' }], error: null };
    if (name === 'generate_receipt_no') return { data: RECEIPT, error: null };
    throw new Error(`Unexpected RPC: ${name}`);
  });
  db.upload.mockReset().mockResolvedValue({ error: null });
  limiter.rateLimit.mockReset().mockResolvedValue({ allowed: true, retryAfterMs: 0 });
  net.mockClear(); unexpected.length = 0;
});
afterEach(() => { vi.useRealTimers(); expect(unexpected).toEqual([]); });
function call(apikey = SERVICE_KEY) {
  return handler(new Request('https://example.supabase.co/functions/v1/generate-recharge-receipt', {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey }, body: JSON.stringify({ payment_intent_id: 'intent-1' }),
  }));
}
const emailCalls = () => net.mock.calls.filter(([url]) => url === 'https://api.resend.com/emails');
const emails = () => emailCalls().map(([, init]) => JSON.parse(String(init?.body)));
async function rejected(status: number, error: string, apikey?: string) {
  const res = await call(apikey);
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject({ error });
  expect(db.tables.wallet_receipts).toEqual([]);
  expect(db.upload).not.toHaveBeenCalled();
  expect(net).not.toHaveBeenCalled();
}
describe('generate-recharge-receipt handler', () => {
  it.each(['', 'sb_secret_TESTtestTESTtestTESTtest02', 'user-token'])('rejects a non-service key %s', async key => {
    await rejected(403, 'Forbidden: internal-only', key);
    expect(db.queries).toEqual([]);
  });
  it('rejects an unknown intent', async () => {
    db.tables.payment_intents = [];
    await rejected(404, 'payment_intent_not_found');
  });
  it('rejects a payment that is not completed', async () => {
    db.tables.payment_intents[0].status = 'pending';
    await rejected(400, 'payment_not_completed');
  });
  it('rejects an ineligible provider', async () => {
    db.tables.payment_intents[0].payment_provider = 'tropipay';
    await rejected(400, 'provider_not_receipt_eligible');
  });
  it('sends the user copy only to the proven RPC address and persists the receipt', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, receipt_no: RECEIPT, storage_path: `user-1/${RECEIPT}.pdf`,
      amounts: { usdRequested: 25, feeUsd: 0.75, usdCharged: 25.75, tcCredited: 10000, exchangeRate: 400 }, user_email: { ok: true }, admin_email: { ok: true } });
    expect(db.rpc).toHaveBeenCalledWith('mailable_user_emails', { p_user_ids: ['user-1'] });
    expect(db.upload).toHaveBeenCalledWith('receipts', `user-1/${RECEIPT}.pdf`, new Uint8Array([37, 80, 68, 70]), { contentType: 'application/pdf', upsert: true });
    expect(db.queries.find(q => q.table === 'wallet_receipts' && q.op === 'insert')?.values).toEqual({
      user_id: 'user-1', payment_intent_id: 'intent-1', receipt_no: RECEIPT, usd_charged: '25.75', fee_usd: '0.75', net_usd: '25.00', tc_credited: '10000.00', exchange_rate: '400.00', exchange_at: NOW.toISOString(), cup_equivalent: '10000.00',
      stripe_payment_intent_id: 'ntp-test-1', card_brand: 'visa', card_last4: '1234', pdf_storage_path: `user-1/${RECEIPT}.pdf`, pdf_generated_at: NOW.toISOString(),
    });
    expect(emails().map(email => email.to)).toEqual(['proven@example.com', 'admin@example.com']);
    expect(emails().map(email => email.to)).not.toContain('unproven@example.com');
    for (const [, init] of emailCalls()) {
      expect(init?.method).toBe('POST');
      expect(init?.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer re_test_not_a_key' });
    }
    for (const email of emails()) {
      expect(email).toMatchObject({ from: 'TriciGo <comprobantes@tricigo.com>', reply_to: 'soporte@tricigo.com', attachments: [{ filename: `${RECEIPT}.pdf`, content: 'JVBERg==' }] });
      expect(email.subject).toContain(RECEIPT);
      expect(email.html).toContain(RECEIPT);
      expect(email.html).toContain('25.75');
      expect(email.html).toContain('Ana Test');
    }
    expect(db.tables.wallet_receipts[0]).toMatchObject({ email_sent_at_user: NOW.toISOString(), email_sent_at_admin: NOW.toISOString() });
  });
  // One PDF goes to whoever paid and, for a diaspora recharge, to the recipient too. The fee is
  // 3 % with a $0.50 minimum (or the intent's fee_usd), so a fixed "(3%)" was wrong on small
  // recharges, and "tu tarjeta" was wrong for the recipient.
  it('the PDF names the fee without a fixed percentage and the card total for any reader', async () => {
    await call();
    expect(db.drawn).toContain('Comisión de servicio');
    expect(db.drawn).not.toContain('Comisión de servicio (3%)');
    expect(db.drawn).toContain('Cargo total a la tarjeta');
    expect(db.drawn).not.toContain('Cargo total a tu tarjeta');
  });
  // TG-120: the unit is "TriciCoin" everywhere a person reads it, the PDF included.
  it('the PDF names the credited amount in TriciCoin, never "TC" or "TRC"', async () => {
    await call();
    expect(db.drawn.filter((text) => /\bTRC\b|\bTC\b/.test(text))).toEqual([]);
    expect(db.drawn.some((text) => /\d TriciCoin$/.test(text))).toBe(true);
  });
  // TG-120: pdf-lib measured "24.500 TriciCoin" narrower than it draws it, so the total passed the margin.
  it('every value of the PDF ends at the right margin, not past it', async () => {
    await call();
    const end = (text: string) => { const at = db.placed.find(p => p.text === text)!; return at.x + glyphs(at.text, at.size); };
    const total = db.placed.filter(p => /\d TriciCoin$/.test(p.text)).at(-1)!.text;
    const values = ['$25.00 USD', '$0.75 USD', '$25.75 USD', 'Ana Test', total];
    const margin = 545;
    for (const text of values) expect(end(text), text).toBeCloseTo(margin, 5);
  });
  /** The text of an e-mail: no tags, numeric entities decoded (wrapHtml writes accents as &#NNN;). */
  const plain = (html: string) =>
    html.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/\s+/g, ' ');
  // A diaspora recharge is told by metadata.source: the old Stripe ones have no payer_name.
  it.each([['with the name of the payer', { payer_name: 'Luis' }], ['without it', {}]])('a diaspora recharge %s: only the payer reads "tu tarjeta"', async (_, name) => {
    db.tables.payment_intents[0].metadata = { source: 'diaspora', payer_email: 'payer@example.com', ...name };
    await call();
    const body = (to: string) => plain(emails().find(email => email.to === to).html);
    expect(body('proven@example.com')).toContain('Cargo total a la tarjeta');
    expect(body('proven@example.com')).not.toMatch(/tu tarjeta|tu pago/);
    expect(body('payer@example.com')).toContain('Cargo total a tu tarjeta');
    expect(db.drawn).toContain('Cargo total a la tarjeta');
  });
  it('a recharge of their own wallet still says it was their card and their payment', async () => {
    await call();
    const body = plain(emails().find(email => email.to === 'proven@example.com').html);
    expect(body).toContain('Recibimos tu pago.');
    expect(body).toContain('Cargo total a tu tarjeta');
  });
  it.each(['no address', 'RPC error'])('does not mail an unproven address: %s', async mode => {
    db.rpc.mockImplementation(async (name: string) => {
      if (name === 'mailable_user_emails') return { data: [], error: mode === 'RPC error' ? { message: 'unavailable' } : null };
      if (name === 'generate_receipt_no') return { data: RECEIPT, error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, user_email: { skipped: true }, admin_email: { ok: true } });
    expect(emails().map(email => email.to)).toEqual(['admin@example.com']);
    expect(db.rpc).toHaveBeenCalledWith('mailable_user_emails', { p_user_ids: ['user-1'] });
    expect(db.tables.wallet_receipts[0]).not.toHaveProperty('email_sent_at_user');
  });
  it('reuses the same receipt number and row on a second invocation without duplicate emails', async () => {
    const first = await call();
    expect(first.status).toBe(200);
    expect((await first.json()).receipt_no).toBe(RECEIPT);
    const second = await call();
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ ok: true, receipt_no: RECEIPT, user_email: { skipped: true }, admin_email: { skipped: true } });
    expect(db.tables.wallet_receipts).toHaveLength(1);
    expect(db.queries.filter(q => q.table === 'wallet_receipts' && q.op === 'insert')).toHaveLength(1);
    expect(db.queries.filter(q => q.table === 'wallet_receipts' && q.op === 'update' && q.values?.receipt_no)).toEqual([
      expect.objectContaining({ filters: [['id', 'wallet_receipts-1']], values: expect.objectContaining({ receipt_no: RECEIPT }) }),
    ]);
    expect(db.rpc.mock.calls.filter(([name]) => name === 'generate_receipt_no')).toHaveLength(1);
    expect(db.upload.mock.calls.map(call => call[1])).toEqual([`user-1/${RECEIPT}.pdf`, `user-1/${RECEIPT}.pdf`]);
    expect(emails()).toHaveLength(2);
  });
});
