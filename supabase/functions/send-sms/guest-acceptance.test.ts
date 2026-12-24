import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Keep the handler and provider selection real. Neither provider can contact the network.
const fake = vi.hoisted(() => ({
  claim: vi.fn(),
  rpc: vi.fn(),
  update: vi.fn(),
  filter: vi.fn(),
  sendSmsViaD7: vi.fn(),
  sendSmsViaDigits: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock('../_shared/d7.ts', () => ({ sendSmsViaD7: fake.sendSmsViaD7 }));
vi.mock('../_shared/digits.ts', () => ({ digitsConfigured: () => true, sendSmsViaDigits: fake.sendSmsViaDigits }));
vi.mock('../_shared/service-key.ts', () => ({
  getServiceKey: () => 'fixture',
  isServiceKeyToken: (value: string) => value === 'fixture',
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    rpc: fake.rpc,
    from(table: string) {
      if (table === 'guest_ride_sms_claims') return { update: fake.update };
      if (table !== 'platform_config') throw new Error('Unexpected table: ' + table);
      return {
        select: () => ({
          eq: (_field: string, key: string) => ({
            abortSignal: () => ({
              maybeSingle: async () => ({
                data: key === 'sms_routes' ? { value: { default: ['d7', 'digits'] } } : null,
                error: null,
              }),
            }),
          }),
        }),
      };
    },
  }),
}));

const rideId = '30000000-0000-4000-8000-000000000011';
const claim = {
  phone: '+12025550125',
  body: 'TriciGo: QA ride. https://example.invalid/track/share/abc123abc123abc123abc123',
};
let handler: (request: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal('fetch', fake.fetch.mockRejectedValue(new Error('No external requests')));
  vi.stubGlobal('Deno', {
    env: { get: (key: string) => key === 'D7_API_TOKEN' ? 'fixture' : undefined },
    serve: (callback: typeof handler) => { handler = callback; },
  });
  await import('./index.ts');
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  fake.claim.mockResolvedValue({ data: claim, error: null });
  fake.rpc.mockReturnValue({ maybeSingle: fake.claim });
  fake.filter.mockReturnValue({ eq: fake.filter, error: null });
  fake.update.mockReturnValue({ eq: fake.filter });
  fake.sendSmsViaD7.mockResolvedValue({ ok: true, status: 200 });
});

async function accept(extra: Record<string, string> = {}) {
  const response = await handler(new Request('https://example.invalid/functions/v1/send-sms', {
    method: 'POST',
    headers: { apikey: 'fixture', 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_type: 'guest_ride_accepted', ride_id: rideId, ...extra }),
  }));
  expect(fake.rpc).toHaveBeenCalledExactlyOnceWith('claim_guest_ride_sms', { p_ride_id: rideId });
  expect(fake.fetch).not.toHaveBeenCalled();
  expect(fake.sendSmsViaDigits).not.toHaveBeenCalled();
  return { status: response.status, body: await response.json() };
}

describe('TG-10 guest acceptance', () => {
  it.each([
    { label: 'queue event with only ride ID and event type', extra: undefined },
    { label: 'event with requester contact and text', extra: { phone: '+12025550105', body: 'Requester text' } },
  ])('uses the claimed recipient and message for a $label', async ({ extra }) => {
    const result = await accept(extra);
    expect(result).toEqual({ status: 200, body: { success: true } });
    expect(fake.sendSmsViaD7).toHaveBeenCalledExactlyOnceWith(claim.phone, claim.body, expect.objectContaining({
      eventType: 'guest_ride_accepted', dataCoding: 'text', tracker: undefined,
    }));
    expect(fake.update).toHaveBeenCalledExactlyOnceWith({ outcome: 'accepted', reason: null });
    expect(fake.filter.mock.calls).toEqual([['ride_id', rideId], ['outcome', 'claimed']]);
  });

  it('skips an ineligible or already consumed invitation', async () => {
    fake.claim.mockResolvedValue({ data: null, error: null });
    expect(await accept({ phone: '+12025550105', body: 'Requester text' }))
      .toEqual({ status: 200, body: { skipped: true } });
    expect(fake.sendSmsViaD7).not.toHaveBeenCalled();
    expect(fake.update).not.toHaveBeenCalled();
  });

  it('reports a queue read failure without sending', async () => {
    fake.claim.mockResolvedValue({ data: null, error: { code: 'QA_ERROR' } });
    expect(await accept()).toEqual({ status: 500, body: { success: false } });
    expect(fake.sendSmsViaD7).not.toHaveBeenCalled();
    expect(fake.update).not.toHaveBeenCalled();
  });

  it.each([
    ['timeout', 'provider_timeout'],
    ['refused', 'provider_failed'],
  ])('records %s without attempting another provider', async (error, reason) => {
    fake.sendSmsViaD7.mockResolvedValue({ ok: false, status: 0, error });
    expect(await accept()).toEqual({ status: 200, body: { success: false } });
    expect(fake.sendSmsViaD7).toHaveBeenCalledExactlyOnceWith(claim.phone, claim.body, expect.anything());
    expect(fake.update).toHaveBeenCalledExactlyOnceWith({ outcome: 'failed', reason });
    expect(fake.filter.mock.calls).toEqual([['ride_id', rideId], ['outcome', 'claimed']]);
  });
});
