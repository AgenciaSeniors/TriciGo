import { beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real broadcast-emergency handler with the real supabase-js and a stubbed fetch that
// stands in for GoTrue, PostgREST and send-sms. Only the rate limiter is replaced (it is DB-backed).
// What it checks: the plate in the passenger's SOS message is the vehicle the ride records
// (00713), and the SOS goes out whatever happens to that read.
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', async () => await import('@supabase/supabase-js'));
vi.mock('../_shared/rate-limiter.ts', () => ({
  rateLimit: vi.fn(async () => ({ allowed: true, remaining: 1, retryAfterMs: 0 })),
  rateLimitResponse: vi.fn(() => new Response('{}', { status: 429 })),
}));

// index.ts reads Deno.env and calls Deno.serve while it loads, so Deno is stubbed in vi.hoisted,
// which runs before the static import below. Fake key material, not a credential.
const { served } = vi.hoisted(() => {
  const env: Record<string, string> = {
    SUPABASE_URL: 'https://proj.example.supabase.co',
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

const PASSENGER = 'a0000000-0000-4000-8000-000000000001';
const DRIVER_USER = 'a0000000-0000-4000-8000-000000000002';
const DP = 'b0000000-0000-4000-8000-000000000001';
const OTHER_DP = 'b0000000-0000-4000-8000-000000000002';
const RIDE = 'd0000000-0000-4000-8000-000000000003';
const V_AUTO = 'c0000000-0000-4000-8000-0000000000a2';

type RideVehicleMode = 'missing_column' | 'recorded' | 'none' | 'network' | 'timeout' | 'driver_changed';
let mode: RideVehicleMode = 'recorded';
let vehiclesNetworkFail = false;
let recordedPlate = 'A222222';
const smsBodies: string[] = [];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  const query = decodeURIComponent(url.search);
  if (path === '/auth/v1/user') return json(200, { id: PASSENGER, aud: 'authenticated', role: 'authenticated' });
  if (path === '/functions/v1/send-sms') {
    smsBodies.push(JSON.parse(String(init?.body)).body);
    return json(200, { success: true, sid: 'sid1' });
  }
  if (path === '/rest/v1/trusted_contacts') {
    return json(200, [{ id: 'c1', name: 'Mamá', phone: '+5355500000', auto_share: true }]);
  }
  if (path === '/rest/v1/users') {
    return json(200, [{ full_name: query.includes(DRIVER_USER) ? 'Carlos Hernández' : 'Ana María Pérez' }]);
  }
  if (path === '/rest/v1/driver_profiles') return json(200, [{ user_id: DRIVER_USER }]);
  if (path === '/rest/v1/rides' && query.includes('select=vehicle_id')) {
    if (mode === 'missing_column') return json(400, { code: '42703', details: null, hint: null, message: 'column rides.vehicle_id does not exist' });
    if (mode === 'timeout') return json(500, { code: '57014', details: null, hint: null, message: 'canceling statement due to statement timeout' });
    if (mode === 'network') throw new TypeError('fetch failed');
    return json(200, [{
      vehicle_id: mode === 'none' ? null : V_AUTO,
      driver_id: mode === 'driver_changed' ? OTHER_DP : DP,
    }]);
  }
  if (path === '/rest/v1/rides') return json(200, [{ id: RIDE, customer_id: PASSENGER, driver_id: DP }]);
  if (path === '/rest/v1/vehicles') {
    if (vehiclesNetworkFail) throw new TypeError('fetch failed');
    if (query.includes(`id=eq.${V_AUTO}`)) return json(200, [{ plate_number: recordedPlate }]);
    if (query.includes(`driver_id=eq.${DP}`) && query.includes('is_active=eq.true')) return json(200, [{ plate_number: 'M111111' }]);
    return json(200, []);
  }
  return json(404, { message: `unexpected ${path}` });
}));

async function sos() {
  const res = await served.handler!(new Request('https://proj.example.supabase.co/functions/v1/broadcast-emergency', {
    method: 'POST',
    headers: { Authorization: 'Bearer user.jwt.token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ride_id: RIDE, latitude: 23.1357, longitude: -82.3666 }),
  }));
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  smsBodies.length = 0;
  vehiclesNetworkFail = false;
  recordedPlate = 'A222222';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('broadcast-emergency: the plate in the passenger SOS (00713)', () => {
  it('names the vehicle the ride records, not any active vehicle of the driver', async () => {
    mode = 'recorded';
    const r = await sos();
    expect(r.status).toBe(200);
    expect(r.body.contacts_notified).toBe(1);
    expect(smsBodies[0]).toContain('Carlos H. / A222222.');
  });

  it('before 00713 (the column does not exist) names the driver active vehicle', async () => {
    mode = 'missing_column';
    const r = await sos();
    expect(r.status).toBe(200);
    expect(smsBodies[0]).toContain('Carlos H. / M111111.');
  });

  it('names no plate when the ride records no vehicle', async () => {
    mode = 'none';
    const r = await sos();
    expect(r.status).toBe(200);
    expect(smsBodies[0]).toContain('Carlos H.');
    expect(smsBodies[0]).not.toMatch(/M111111|A222222/);
  });

  it('names no plate when the ride changed drivers between the two reads', async () => {
    mode = 'driver_changed';
    const r = await sos();
    expect(r.status).toBe(200);
    expect(smsBodies[0]).not.toMatch(/M111111|A222222/);
  });

  it('names no plate on a read error after 00713, never another vehicle', async () => {
    mode = 'timeout';
    const r = await sos();
    expect(r.status).toBe(200);
    expect(r.body.contacts_notified).toBe(1);
    expect(smsBodies[0]).not.toMatch(/M111111|A222222/);
  });

  it('still sends the SOS when the ride and vehicle reads both fail', async () => {
    mode = 'network';
    vehiclesNetworkFail = true;
    const r = await sos();
    expect(r.status).toBe(200);
    expect(r.body.contacts_notified).toBe(1);
    expect(smsBodies).toHaveLength(1);
  });

  it('cleans a plate with control characters and cuts it to 15', async () => {
    mode = 'recorded';
    recordedPlate = 'AB\n12\u0007 345 evil.example/xyzw';
    const r = await sos();
    expect(r.status).toBe(200);
    expect(smsBodies[0]).not.toMatch(/[\n\u0007]/);
    expect(smsBodies[0]).not.toContain('evil.example/xyzw');
  });
});
