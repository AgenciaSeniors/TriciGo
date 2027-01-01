// The offer card says what TriciGo adds when it pays the passenger's discount back to the driver
// (TG-102), in the ride's unit and in Eduardo's words of 23/12: "+500 CUP de promoción, los paga
// TriciGo". The line and the amount are TG-36's (home.offer_discount_covered, driverExpectedFare):
// a promo code's or a partner place's discount, never the shared-ride one, as complete_ride_and_pay
// does (00481, 00560, 00347). The amount is what reaches the driver, the discount less its commission,
// so the figures of the card add up (TG-109); the notification says the discount itself (00821).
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
/** The three figures of the offer (TG-109): what stays, the cash to collect and the commission, with their names. */
const figures = () => ['net', 'cash', 'commission'].map((name) => document.querySelector(`[data-testid="driver-payment-${name}"]`)?.textContent);

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

const paidByTriciGo = (amount: string) => `+~${amount} de promoción, los paga TriciGo`;

async function show(ride: Partial<Ride> & Record<string, unknown>) {
  await renderScreen(IncomingRideCard, { ...props, ride: { ...RIDE, ...ride } as Ride });
  await waitFor(() => expect(screenText()).toContain('Hotel Nacional'), 3000);
}

describe('the offer card of a ride with a promo', () => {
  // What stays is the same as without the promo: 2,000 less its commission, plus what TriciGo pays
  // back (the 500 less theirs, 425), is 2,125.
  it('says what TriciGo pays under the figures', async () => {
    await show({});
    expect(figures()).toEqual(['TE QUEDAN~2,125 CUP', 'Cobras en efectivo~2,000 CUP', 'Comisión~300 CUP']);
    expect(screenText()).toContain(paidByTriciGo('425 CUP'));
    // An estimate until the charge, as the three figures, and it is heard as one (TG-109).
    expect(document.querySelector('[aria-label="+unos 425 CUP de promoción, los paga TriciGo"]')).toBeTruthy();
  });

  it('names TriciCoin on a ride paid with TriciCoin', async () => {
    await show({ payment_method: 'tricicoin' });
    // The cash is always in CUP, and here there is none.
    expect(figures()).toEqual(['TE QUEDAN~2,125 TriciCoin', 'Cobras en efectivo~0 CUP', 'Comisión~300 TriciCoin']);
    expect(screenText()).toContain(paidByTriciGo('425 TriciCoin'));
    expect(screenText().replace('Cobras en efectivo~0 CUP', '')).not.toMatch(/\d CUP/);
  });

  it('counts only the promo on a shared ride with a promo', async () => {
    await show({ discount_amount_cup: 800, shared_ride_discount_cup: 300 });
    expect(figures()).toEqual(['TE QUEDAN~1,870 CUP', 'Cobras en efectivo~1,700 CUP', 'Comisión~255 CUP']);
    expect(screenText()).toContain(paidByTriciGo('425 CUP'));
  });

  it('counts a partner place discount, which TriciGo also pays back', async () => {
    await show({ promo_code_id: null, discount_amount_cup: 250, partner_discount_cup: 250 });
    // 2,250 − 338 + 213 = 2,125.
    expect(screenText()).toContain(paidByTriciGo('213 CUP'));
  });

  it('promises nothing for the shared-ride discount alone', async () => {
    await show({ promo_code_id: null, discount_amount_cup: 300, shared_ride_discount_cup: 300 });
    expect(screenText()).not.toContain('paga TriciGo');
    expect(figures()).toEqual(['TE QUEDAN~1,870 CUP', 'Cobras en efectivo~2,200 CUP', 'Comisión~330 CUP']);
  });

  it('promises nothing without a discount', async () => {
    await show({ discount_amount_cup: 0 });
    expect(screenText()).not.toContain('paga TriciGo');
    expect(figures()).toEqual(['TE QUEDAN~2,125 CUP', 'Cobras en efectivo~2,500 CUP', 'Comisión~375 CUP']);
  });
});
