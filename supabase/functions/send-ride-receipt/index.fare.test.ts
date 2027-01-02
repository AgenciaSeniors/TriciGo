import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FARE_DRIVER_PROFILE_ID, FARE_DRIVER_USER_ID, FARE_RIDER_ID, PAID_FARE_RIDES, readCup, sumRead, type FareRideCase, type ReadLine } from '../../../packages/screen-test/src/fareRides';
import { FARE_WORDS, sayFare, type FareWord } from '../_shared/fare-breakdown.ts';
import { renderTemplate } from '../_shared/email-templates/index.ts';

// TG-36: the receipt e-mail says the same lines, amounts and reasons as the app, the web and the
// PDF, for the same rides (packages/screen-test/src/fareRides.ts). The real handler with the real
// supabase-js, over a fetch that stands in for GoTrue, PostgREST and send-email; the e-mail is
// what the real template prints. Only the rate limiter is replaced (it is DB-backed).
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', async () => await import('@supabase/supabase-js'));
vi.mock('../_shared/rate-limiter.ts', () => ({ rateLimit: vi.fn(async () => ({ allowed: true, remaining: 1, retryAfterMs: 0 })) }));

// index.ts reads Deno.env and calls Deno.serve while it loads. Fake key material, not a credential.
const { served } = vi.hoisted(() => {
  const env: Record<string, string> = {
    SUPABASE_URL: 'https://proj.example.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_test',
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }),
  };
  const served: { handler?: (req: Request) => Promise<Response> } = {};
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (handler: (req: Request) => Promise<Response>) => { served.handler = handler; },
  });
  return { served };
});
import './index.ts';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const missingColumn = () => json(400, { code: '42703', message: 'column ride_pricing_snapshots.zone_min_fare does not exist' });

let caller: string;
let current: FareRideCase;
let withoutZones: boolean;
let broken: string | null;
let sent: { template: string; data: Record<string, unknown> }[];

/** What the database builds (00751 and 00772): generic rates, and no waiting, discount or subsidy. */
function sqlData(c: FareRideCase, driver: boolean) {
  const { ride } = c;
  const trip = {
    completed_at: ride.completed_at, created_at: ride.created_at,
    pickup_address: ride.pickup_address, dropoff_address: ride.dropoff_address,
    service_type: ride.service_type, payment_method: ride.payment_method, distance_km: 5.4, duration_minutes: 16,
  };
  const commission = c.snapshots.find((s) => s.snapshot_type === 'final')!;
  return driver
    ? { ...trip, stops: c.stops.map((s) => s.address), gross_fare: ride.final_fare_cup, commission_rate: commission.commission_rate,
        commission_amount: commission.commission_amount, tip_amount: ride.tip_amount,
        net_earnings: ride.final_fare_cup! - commission.commission_amount + ride.tip_amount }
    : { ...trip, driver_name: 'Carlos', base_fare: 1111, distance_charge: 2222, time_charge: 333, surge_multiplier: ride.surge_multiplier,
        discount_amount: 0, final_fare: ride.final_fare_cup, tip_amount: ride.tip_amount, estimated_fare: ride.estimated_fare_cup };
}

vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname.replace('/rest/v1/', '');
  const select = url.searchParams.get('select') ?? '';
  if (path === broken) return json(500, { code: '57014', message: 'canceling statement due to statement timeout' });
  if (path === '/auth/v1/user') return json(200, { id: caller, aud: 'authenticated', role: 'authenticated' });
  if (path === '/functions/v1/send-email') {
    sent.push(JSON.parse(String(init?.body)));
    return json(200, { success: true });
  }
  if (path === 'rpc/mailable_user_emails') return json(200, [{ user_id: caller, email: 'someone@example.com' }]);
  if (path === 'rpc/_ride_receipt_email_data') return json(200, sqlData(current, false));
  if (path === 'rpc/_ride_driver_receipt_email_data') return json(200, sqlData(current, true));
  if (path === 'rides') return json(200, [current.ride]);
  if (path === 'driver_profiles') return json(200, [{ user_id: FARE_DRIVER_USER_ID }]);
  if (path === 'ride_pricing_snapshots') return withoutZones && select.includes('zone_min_fare') ? missingColumn() : json(200, current.snapshots);
  if (path === 'ride_waypoints') return json(200, current.stops);
  if (path === 'ledger_transactions') {
    const subsidy = current.driver!.subsidyCup;
    expect(url.searchParams.get('idempotency_key')).toBe(`eq.promo_subsidy:${current.ride.id}`);
    // Both sides of the transaction: the service key reads the platform's too.
    return json(200, subsidy > 0 ? [{ id: 't1', ledger_entries: [{ amount: -subsidy }, { amount: subsidy }] }] : []);
  }
  return json(404, { message: `unexpected ${path}` });
}));

async function ask(body: Record<string, unknown> = {}): Promise<Response> {
  return served.handler!(new Request('https://proj.example.supabase.co/functions/v1/send-ride-receipt', {
    method: 'POST',
    headers: { Authorization: 'Bearer user.jwt.token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ride_id: current.ride.id, ...body }),
  }));
}

function plain(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/\s+/g, ' ').trim();
}

/** The e-mail the person gets: every "label, amount" row in order, and all its text. */
async function receivedBy(who: 'rider' | 'driver', locale = 'es'): Promise<{ rows: ReadLine[]; text: string }> {
  caller = who === 'rider' ? FARE_RIDER_ID : FARE_DRIVER_USER_ID;
  const res = await ask({ role: who, locale });
  expect(await res.json()).toEqual({ sent: true });
  const { html } = renderTemplate(sent[0]!.template as never, sent[0]!.data);
  const rows = [...html.matchAll(/<td[^>]*>([^<]*)<\/td>\s*<td align="right"[^>]*>([^<]*)<\/td>/g)]
    .map(([, label, value]) => [plain(label!), plain(value!)] as ReadLine);
  return { rows, text: plain(html) };
}

beforeEach(() => {
  sent = [];
  withoutZones = false;
  broken = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the receipt e-mail of each ride (TG-36)', () => {
  it.each(PAID_FARE_RIDES.map((c) => [c.name, c] as const))('%s: the rider reads the same lines, and they add up', async (_, c) => {
    current = c;
    expect(c.ride.driver_id).toBe(FARE_DRIVER_PROFILE_ID);
    const { rows, text } = await receivedBy('rider');
    expect(rows).toEqual([...c.lines, ['Total cobrado', c.total]]);
    expect(sumRead(rows.slice(0, -1))).toBe(readCup(c.total!));
    for (const reason of c.reasons) expect(text).toContain(reason);
    if (!c.reasons.some((r) => r.startsWith('Precio de la franja'))) expect(text).not.toContain('Precio de la franja');
    if (!c.reasons.some((r) => r.startsWith('Tarifa mínima de zona'))) expect(text).not.toContain('Tarifa mínima de zona');
    for (const stop of c.stops) expect(text).toContain(stop.address);
    if (c.ride.payment_method === 'mixed') expect(text).toContain('Mixto: 950 CUP con TriciCoin + 750 CUP en efectivo');
  });

  it.each(PAID_FARE_RIDES.map((c) => [c.name, c] as const))('%s: the driver reads what was charged and what is left', async (_, c) => {
    current = c;
    const { rows, text } = await receivedBy('driver');
    const driver = c.driver!;
    const read = Object.fromEntries(rows);
    expect(read['Tarifa total']).toBe(driver.fare);
    expect(read[driver.commission[0]]).toBe(driver.commission[1]);
    expect(read['Propina']).toBe(driver.tip ?? undefined);
    expect(read['Subsidio de la promoción']).toBe(driver.subsidyCup ? `+${driver.subsidyCup} CUP` : undefined);
    expect(read['Te quedas con']).toBe(driver.keeps);
    const amount = (label: string) => (read[label] ? readCup(read[label]!) : 0);
    const wait = `Cargo por espera (${c.ride.wait_time_minutes} min)`;
    expect(amount(wait)).toBe(c.ride.wait_time_charge_cup);
    expect(amount('Tarifa del viaje') + amount(wait)).toBe(amount('Tarifa total'));
    expect(amount('Tarifa total') + amount(driver.commission[0]) + amount('Propina') + amount('Subsidio de la promoción')).toBe(amount('Te quedas con'));
    if (c.ride.payment_method === 'mixed') expect(text).toContain('Mixto: 950 CUP con TriciCoin + 750 CUP en efectivo');
  });

  it.each(['en', 'pt'] as const)('in %s, with the words of the app', async (language) => {
    current = PAID_FARE_RIDES.find((c) => c.name.startsWith('stop, raise'))!;
    const { rows, text } = await receivedBy('rider', language);
    const say = (word: FareWord, vars?: Record<string, number>) => sayFare(language, { word, vars });
    expect(rows).toEqual([
      [say('trip'), '5,000 CUP'], [say('stops'), '+1,000 CUP'], [say('raise', { pct: 20 }), '+1,200 CUP'], [say('discount'), '-1,000 CUP'],
      [say('wait_minutes', { min: 7 }), '+200 CUP'], [say('tip'), '+640 CUP'], [say('total_charged'), '7,040 CUP'],
    ]);
    for (const spanish of [FARE_WORDS.es.trip, FARE_WORDS.es.wait, FARE_WORDS.es.tip, 'Método de pago', 'Gracias']) expect(text).not.toContain(spanish);
  });
});

describe('when the price cannot be read whole', () => {
  beforeEach(() => { current = PAID_FARE_RIDES.find((c) => c.name.startsWith('stop, raise'))!; });

  it('without the zone columns (before 00725) it still says the stops and the band', async () => {
    withoutZones = true;
    const { rows, text } = await receivedBy('rider');
    expect(rows).toContainEqual(['Recargo por paradas', '+1,000 CUP']);
    expect(text).toContain('Precio de la franja de 06:00 a 12:00');
  });

  it.each([
    ['rider', 'ride_pricing_snapshots'], ['rider', 'ride_waypoints'], ['driver', 'ride_pricing_snapshots'], ['driver', 'ledger_transactions'],
  ] as const)('sends the %s nothing when %s fails, and says so', async (who, table) => {
    broken = table;
    caller = who === 'rider' ? FARE_RIDER_ID : FARE_DRIVER_USER_ID;
    const res = await ask({ role: who });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ sent: false, error: 'internal' });
    expect(sent).toEqual([]);
  });
});
