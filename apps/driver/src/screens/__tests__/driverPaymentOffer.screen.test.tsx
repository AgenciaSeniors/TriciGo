// ============================================================
// TG-109: the offer card says what stays with the driver, the cash to collect
// and the commission, with the names every trip screen uses.
//
// The real card with the real figures: the commission rate comes from
// platform_config (an empty answer leaves the default 15 %).
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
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

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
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
    // Without it the figures do not add up: 1950 − 293 + 553 = 2210. The 650 of the discount pay their
    // own commission, so next to the three figures they gave 2307. One sentence says it, not two.
    expect(1950 - 293 + 553).toBe(2210);
    expect(screenText()).toContain(tr('home.offer_discount_covered', { ...D, amount: `~${formatCUP(553)}` }));
    expect(screenText()).not.toContain(formatCUP(650));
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

// Codex, second round on #1474 (R1-02): a shipment of the business pilot keeps its own 15 % (00848) and
// the offer cannot tell it from another company's, so the general rate may promise more than what stays.
describe('the offer of a shipment a company pays', () => {
  beforeEach(() => {
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: '0.10' }]));
  });
  const shipment = { ride_mode: 'cargo', payment_method: 'corporate', corporate_account_id: 'c0000000-0000-0000-0000-000000000001', estimated_fare_cup: 2000 } as Partial<Ride>;
  const fare = () => document.querySelector('[data-testid="offer-fare"]');

  it('says the fare, never what stays nor a commission', async () => {
    await showOffer(offer(shipment));
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/platform_config'))).toBe(true));
    // An estimate, and it says so to whoever reads it and to whoever hears it (R1-05, third round).
    expect(fare()?.textContent).toContain(`~${formatTRC(2000)}`);
    expect(fare()?.getAttribute('aria-label')).toBe(`${tr('trip.total_fare', D)}: unos ${formatTRC(2000)}`);
    for (const figure of ['cash', 'commission', 'net'] as const) expect(cell(figure)).toBe('');
    expect(screenText()).not.toMatch(/1[.,\s]?(800|700)/);
    expect(screenText()).not.toContain(tr('trip_payment.net', D).toUpperCase());
  });

  it.each([
    ['a personal shipment', { ...shipment, payment_method: 'cash', corporate_account_id: null }, `~${formatCUP(1800)}`],
    ['a passenger of a company', { ...shipment, ride_mode: 'passenger' }, `~${formatTRC(1800)}`],
  ])('%s keeps the figures, with the general rate', async (_name, over, net) => {
    await showOffer(offer(over as Partial<Ride>));
    await waitFor(() => expect(cell('net')).toContain(net));
    expect(fare()).toBeNull();
  });
});
