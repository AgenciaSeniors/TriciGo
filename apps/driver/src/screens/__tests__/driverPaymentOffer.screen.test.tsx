// ============================================================
// TG-109: the offer card says what stays with the driver, the cash to collect
// and the commission, with the names every trip screen uses.
//
// The real card with the real figures: the commission rate comes from
// platform_config (an empty answer leaves the default 15 %).
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';
import { IncomingRideCard } from '@/components/IncomingRideCard';

const D = { ns: 'driver' };

const offer = (over: Partial<Ride>) => ({
  id: 'e1000000-0000-0000-0000-000000000109',
  customer_id: 'c1000000-0000-0000-0000-000000000001',
  driver_id: null,
  service_type: 'triciclo_basico',
  ride_mode: 'passenger',
  status: 'searching',
  payment_method: 'cash',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 },
  pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1436, longitude: -82.3828 },
  dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 2600,
  discount_amount_cup: 0,
  estimated_distance_m: 3000,
  estimated_duration_s: 600,
  scheduled_at: null,
  is_scheduled: false,
  offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
  ...over,
}) as unknown as Ride;

const cell = (figure: 'cash' | 'commission' | 'net') =>
  document.querySelector<HTMLElement>(`[data-testid="driver-payment-${figure}"]`)?.textContent ?? '';

async function showOffer(ride: Ride) {
  await renderScreen(() => (
    <IncomingRideCard
      ride={ride}
      onAccept={() => {}}
      onReject={() => {}}
      driverCustomRateCup={null}
      serviceConfig={null}
    />
  ), {});
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('the offer card money', () => {
  it('a cash ride: what stays, big, and the cash to collect with the commission', async () => {
    await showOffer(offer({}));
    expect(cell('net')).toBe(`${tr('trip_payment.net', D).toUpperCase()}~${formatCUP(2210)}`);
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}~${formatCUP(2600)}`);
    expect(cell('commission')).toBe(`${tr('trip_payment.commission', D)}~${formatCUP(390)}`);
    expect(screenText()).not.toContain(tr('trip.total_fare', D).toUpperCase());
    expect(screenText()).not.toContain(tr('trip.total_fare', D));
  });

  it('a TriciCoin ride: nothing to collect, an estimate too, and what stays in TriciCoin', async () => {
    await showOffer(offer({ payment_method: 'tricicoin' }));
    // A short balance (00637) or an unanswered "Ya terminé" (00697) can turn it into cash.
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}~${formatCUP(0)}`);
    expect(cell('net')).toContain(`~${formatTRC(2210)}`);
  });

  it('a promo code: less cash to collect, the same that stays (TriciGo pays for it)', async () => {
    await showOffer(offer({ discount_amount_cup: 650, promo_code_id: 'a1000000-0000-0000-0000-000000000001' }));
    expect(cell('cash')).toContain(`~${formatCUP(1950)}`);
    expect(cell('commission')).toContain(`~${formatCUP(293)}`);
    expect(cell('net')).toContain(`~${formatCUP(2210)}`);
    // Without it the figures do not add up (1950 − 293 ≠ 2210). One sentence says it, not two.
    expect(screenText()).toContain(tr('home.offer_discount_covered', { ...D, amount: formatCUP(650) }));
    expect(screenText()).not.toContain(tr('trip_payment.note_promo', { ...D, amount: `~${formatTRC(553)}` }));
  });

  it('a partner-place discount: TriciGo pays for it too (00560)', async () => {
    await showOffer(offer({ discount_amount_cup: 300, partner_discount_cup: 300 }));
    expect(cell('cash')).toContain(`~${formatCUP(2300)}`);
    expect(cell('net')).toContain(`~${formatCUP(2210)}`);
  });

  it('a discount that takes the whole fare: still says what stays, and its 0 is an estimate', async () => {
    await showOffer(offer({ discount_amount_cup: 2600, promo_code_id: 'a1000000-0000-0000-0000-000000000001' }));
    // The wait charged at the close turns into cash and commission even here.
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}~${formatCUP(0)}`);
    expect(cell('commission')).toBe(`${tr('trip_payment.commission', D)}~${formatCUP(0)}`);
    expect(cell('net')).toContain(`~${formatCUP(2210)}`);
  });

  it('a company ride: nothing to collect', async () => {
    await showOffer(offer({ payment_method: 'corporate' }));
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}${formatCUP(0)}`);
    // The company may have its own rate: its commission is known only once the server charges it.
    expect(document.querySelector('[data-testid="driver-payment-commission"]')).toBeNull();
    expect(cell('net')).toContain(`~${formatTRC(2210)}`);
  });
});
