// The push of an offer and its card say the same amount in the same currency (TG-102). Both read
// supabase/tests/00821/card-cases.psv: this file draws the real card for each case, and the rehearsal
// of 00821 reads the push the database sends for the same ride. If one of the two changes its
// currency, its commas or its discount, one of the two tests fails.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { driverExpectedFare, driverRideAmount } from '@tricigo/utils';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { IncomingRideCard } from '@/components/IncomingRideCard';

const [header, ...rows] = readFileSync(resolve(__dirname, '../../../../../supabase/tests/00821/card-cases.psv'), 'utf8')
  .trim().split(/\r?\n/).map((line) => line.split('|'));
const CASES = rows.map((row) => Object.fromEntries(header!.map((name, i) => [name, row[i] ?? ''])) as Record<string, string>);

const rideOf = (c: Record<string, string>) => ({
  id: 'e1000000-0000-0000-0000-000000000821', customer_id: 'c1000000-0000-0000-0000-000000000001', driver_id: null,
  service_type: 'moto_standard', status: 'searching', ride_mode: c.ride_mode,
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, pickup_address: 'Calle 23 y L',
  dropoff_location: { latitude: 23.1436, longitude: -82.3828 }, dropoff_address: 'Hotel Nacional',
  estimated_distance_m: 3200, estimated_duration_s: 600,
  payment_method: c.payment_method, is_split: c.is_split === 't', estimated_fare_cup: Number(c.estimated),
  discount_amount_cup: Number(c.discount), shared_ride_discount_cup: Number(c.shared), partner_discount_cup: Number(c.partner),
  promo_code_id: c.promo_code === 't' ? 'a1000000-0000-0000-0000-000000000001' : null,
  offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
}) as unknown as Ride;

const props = { onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null };
const figure = (name: string) => document.querySelector(`[data-testid="driver-payment-${name}"]`)?.textContent;

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe("the offer card says what the offer's push says", () => {
  it.each(CASES.map((c) => [`${c.ride_mode}, ${c.payment_method}${c.is_split === 't' ? ', split' : ''}, ${c.estimated} less ${c.discount}`, c] as const))(
    '%s', async (_, c) => {
      const ride = rideOf(c);
      // TG-109: the card says what stays, the cash to collect and the commission; the push, the fare
      // they come from. In cash that fare is what the driver collects.
      const { fareCup, keepsCup, coveredCup, subsidyCup } = driverExpectedFare(ride, 0.15);
      expect(driverRideAmount(ride, fareCup)).toBe(c.fare);
      await renderScreen(IncomingRideCard, { ...props, ride });
      if (['cash', 'tricicoin', 'mixed', 'corporate'].includes(c.payment_method!)) {
        await waitFor(() => expect(figure('net')).toContain(`~${driverRideAmount(ride, keepsCup)}`));
        if (c.payment_method === 'cash') expect(figure('cash')).toContain(`~${c.fare}`);
      } else {
        await waitFor(() => expect(document.querySelector('[data-testid="offer-fare"]')?.getAttribute('aria-label')).toBe(`Tarifa total: unos ${c.fare}`));
      }
      // The push says the discount TriciGo pays back; the card, what of it reaches the driver, so its
      // figures add up (TG-109).
      expect(coveredCup ? driverRideAmount(ride, coveredCup) : '').toBe(c.paid_back);
      if (c.paid_back) expect(screenText()).toContain(tr('home.offer_discount_covered', { ns: 'driver', amount: `~${driverRideAmount(ride, subsidyCup)}` }));
      else expect(screenText()).not.toContain('los paga TriciGo');
    });

  it('covers the four ways to pay, with and without a promotion', () => {
    for (const method of ['cash', 'tricicoin', 'mixed', 'corporate']) {
      const seen = CASES.filter((c) => c.payment_method === method).map((c) => c.promo_code);
      expect(new Set(seen), method).toEqual(new Set(['t', 'f']));
    }
  });

  it.each([['cash', '+250 CUP del pasajero'], ['tricicoin', '+250 TriciCoin del pasajero']])(
    'a raised offer paid with %s says the raise in the same currency', async (method, pill) => {
      const ride = { ...rideOf(CASES[0]!), payment_method: method, estimated_fare_cup: 2750, fare_raise_cup: 250 } as unknown as Ride;
      await renderScreen(IncomingRideCard, { ...props, ride });
      await waitFor(() => expect(screenText()).toContain(pill));
    });
});
