// The offer card says what TriciGo adds when it pays a promo back to the driver (TG-102,
// Eduardo 23/12): "+500 CUP de promoción, los paga TriciGo" under the fare. Only when
// complete_ride_and_pay pays it back (00481, 00560): a promo code, never the shared-ride discount.
// The same rule as the offer push (migration 00819, _offer_paid_back_discount_cup).
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { IncomingRideCard } from '@/components/IncomingRideCard';

const RIDE = {
  id: 'e1000000-0000-0000-0000-000000000102', customer_id: 'c1000000-0000-0000-0000-000000000001', driver_id: null,
  service_type: 'moto_standard', status: 'searching', payment_method: 'cash', ride_mode: 'passenger',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1436, longitude: -82.3828 }, dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 2500, estimated_distance_m: 3000, estimated_duration_s: 600,
  discount_amount_cup: 500, shared_ride_discount_cup: 0, promo_code_id: 'a1000000-0000-0000-0000-000000000001',
  offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
} as unknown as Ride;
const props = { onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null };
const fareLabel = () => document.querySelector('[aria-label^="Tarifa total: "]')?.getAttribute('aria-label') ?? '';

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

async function show(ride: Partial<Ride> & Record<string, unknown>) {
  await renderScreen(IncomingRideCard, { ...props, ride: { ...RIDE, ...ride } as Ride });
  await waitFor(() => expect(screenText()).toContain('Hotel Nacional'), 3000);
}

describe('the offer card of a ride with a promo', () => {
  it('says what TriciGo pays under the fare, and the screen reader says it with the fare', async () => {
    await show({});
    expect(screenText()).toContain('2,000 CUP');
    expect(screenText()).toContain('+500 CUP de promoción, los paga TriciGo');
    expect(fareLabel()).toBe('Tarifa total: 2,000 CUP. +500 CUP de promoción, los paga TriciGo');
  });

  it('names TriciCoin on a ride paid with TriciCoin', async () => {
    await show({ payment_method: 'tricicoin' });
    expect(screenText()).toContain('+500 TriciCoin de promoción, los paga TriciGo');
  });

  it('counts only the promo on a shared ride with a promo', async () => {
    await show({ discount_amount_cup: 800, shared_ride_discount_cup: 300 });
    expect(screenText()).toContain('1,700 CUP');
    expect(screenText()).toContain('+500 CUP de promoción, los paga TriciGo');
  });

  it('counts a partner place discount, which TriciGo also pays back', async () => {
    await show({ promo_code_id: null, discount_amount_cup: 250, partner_discount_cup: 250 });
    expect(screenText()).toContain('+250 CUP de promoción, los paga TriciGo');
  });

  it('promises nothing for the shared-ride discount alone', async () => {
    await show({ promo_code_id: null, discount_amount_cup: 300, shared_ride_discount_cup: 300 });
    expect(screenText()).toContain('2,200 CUP');
    expect(screenText()).not.toContain('los paga TriciGo');
    expect(fareLabel()).toBe('Tarifa total: 2,200 CUP');
  });

  it('promises nothing without a discount', async () => {
    await show({ discount_amount_cup: 0 });
    expect(screenText()).not.toContain('los paga TriciGo');
    expect(fareLabel()).toBe('Tarifa total: 2,500 CUP');
  });
});
