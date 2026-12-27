// TG-109: the offer says a commission and what the driver keeps only with the rate that was read. It
// started at 15 % and stayed there when the read failed, so with another rate the figures were wrong.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';
import { advance, flush, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { IncomingRideCard } from '@/components/IncomingRideCard';
import { forgetCommissionRate } from '@/hooks/useCommissionRate';

const ride = {
  id: 'e1000000-0000-0000-0000-000000001474', customer_id: 'c1000000-0000-0000-0000-000000000001', driver_id: null,
  service_type: 'moto_standard', status: 'searching', ride_mode: 'passenger', payment_method: 'cash', is_split: false,
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, pickup_address: 'Calle 23 y L',
  dropoff_location: { latitude: 23.1436, longitude: -82.3828 }, dropoff_address: 'Hotel Nacional',
  estimated_distance_m: 3200, estimated_duration_s: 600, estimated_fare_cup: 2600,
  offer_expires_at: new Date(Date.now() + 600_000).toISOString(),
} as unknown as Ride;
const props = { ride, onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null };
const figure = (name: string) => document.querySelector(`[data-testid="driver-payment-${name}"]`)?.textContent ?? '';

let backend: FakeSupabase;
let answer: (req: FakeRequest) => Response | Promise<Response>;
const rate = (value: string) => (req: FakeRequest) => restRowsResponse(req, [{ value }]);
beforeEach(() => {
  forgetCommissionRate();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/platform_config', (req) =>
    (req.path.includes('commission_rate') ? answer(req) : emptyRestResponse(req)));
});

/** The cash is known without the rate; what depends on it is not said. */
function onlyTheFare() {
  expect(screenText()).toContain('2,600 CUP');
  expect(figure('commission')).not.toMatch(/\d/);
  expect(figure('net')).not.toMatch(/\d/);
}

describe('the commission of an offer', () => {
  it('is not said while the rate is on its way', async () => {
    let open = () => {};
    answer = (req) => new Promise<Response>((done) => { open = () => done(rate('0.20')(req)); });
    await renderScreen(IncomingRideCard, props);
    await flush();
    onlyTheFare();
    open();
    await waitFor(() => expect(figure('commission')).toContain('~520 CUP'));
    expect(figure('net')).toContain('~2,080 CUP');
  });

  it('is not said when the read fails, and comes with the next one', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      answer = () => json({ message: 'boom' }, { status: 500 });
      await renderScreen(IncomingRideCard, props);
      await flush();
      onlyTheFare();
      answer = rate('0.20');
      await advance(30_000);
      await waitFor(() => expect(figure('commission')).toContain('~520 CUP'));
      expect(figure('net')).toContain('~2,080 CUP');
    } finally { vi.useRealTimers(); }
  });

  it('with no rate stored, it is the one the server charges by default', async () => {
    answer = (req) => restRowsResponse(req, []);
    await renderScreen(IncomingRideCard, props);
    await waitFor(() => expect(figure('commission')).toContain('~390 CUP'));
    expect(figure('net')).toContain('~2,210 CUP');
  });
});
