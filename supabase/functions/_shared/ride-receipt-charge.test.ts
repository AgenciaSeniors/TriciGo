import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { PAID_FARE_RIDES, sumRead, type ReadLine } from '../../../packages/screen-test/src/fareRides';
import { rideReceiptHtml, rideReceiptSubject, type RideReceiptData } from './email-templates/ride_receipt.ts';
import { withRideCharge } from './ride-receipt-charge.ts';

// The bodies the database queues: supabase/tests/00814 completes these rides in Postgres and
// compares what the trigger sent with this same file.
const payloads = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../tests/00814/payloads.json', import.meta.url)), 'utf8'),
) as Record<string, { data: Record<string, unknown> }>;
const plain = payloads['plain cash ride, es']!.data;
const full = payloads['stops, raise, discounts, waiting, rain and a wallet that falls short, en']!.data;
const airport = payloads['airport minimum, pt']!.data;
const old = payloads['old ride without the estimate snapshot, blank language']!.data;

const entities = (html: string) =>
  html.replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code))).replace(/\s+/g, ' ').trim();

/** The e-mail as it is read: every table row in one line. */
const read = (data: Record<string, unknown>) => entities(
  rideReceiptHtml(withRideCharge(data) as unknown as RideReceiptData)
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, ' '),
);
const fareOf = (data: Record<string, unknown>) =>
  withRideCharge(data).fare as { lines: { key: string; cup: number }[] } | undefined;
const with_ = (data: Record<string, unknown>, ride: Record<string, unknown>) => {
  const charge = data.charge as { ride: Record<string, unknown> };
  return { ...data, charge: { ...charge, ride: { ...charge.ride, ...ride } } };
};

describe('the automatic ride receipt says why the ride cost that', () => {
  it('Spanish, a plain ride', () => {
    const text = read(plain);
    expect(text).toContain('Tarifa del viaje 2,400 CUP Total cobrado 2,400 CUP');
    expect(text).toContain('Precio de la franja de 06:00 a 12:00 (hora de Cuba)');
    expect(text).toContain('Método de pago: Efectivo');
  });

  it('English, every line at once, and the lines add up to the total', () => {
    const text = read(full);
    expect(text).toContain(
      'Trip fare 8,400 CUP Stops surcharge +1,500 CUP Offer increase (+10%) +900 CUP Discount -500 CUP '
      + 'Shared ride discount -700 CUP Waiting charge (3 min) +237 CUP Total charged 9,837 CUP',
    );
    expect(text).toContain('Includes ×1.3 for bad weather');
    expect(text).toContain('El Capitolio Plaza de la Revolución Calle 23 y 12 Miramar');
    expect(text).toContain('Payment method: Mixed: 4,000 CUP with TriciCoin + 5,837 CUP in cash');
    expect(fareOf(full)!.lines.reduce((sum, line) => sum + line.cup, 0)).toBe(9837);
  });

  it('Portuguese, the airport minimum', () => {
    const text = read(airport);
    expect(text).toContain('Tarifa da viagem 24,500 CUP Total cobrado 24,500 CUP');
    expect(text).toContain('Tarifa mínima da zona: Aeropuerto José Martí');
  });

  it('has a subject in each language', () => {
    expect(['es', 'en', 'pt', 'fr', null].map((locale) => rideReceiptSubject(locale))).toEqual([
      'Tu recibo de viaje TriciGo', 'Your TriciGo ride receipt', 'Seu recibo de viagem TriciGo',
      'Tu recibo de viaje TriciGo', 'Tu recibo de viaje TriciGo',
    ]);
  });
});

// The same rides the app, the web, the PDF and the receipt button are tested with, with the lines
// written by hand (send-ride-receipt/index.fare.test.ts is the button). The one older than the
// snapshots has none: the automatic e-mail does not explain it (below).
const explained = PAID_FARE_RIDES.filter((c) => c.snapshots.some((s) => s.snapshot_type === 'estimate'));
it('leaves out only the ride older than the snapshots', () => expect(PAID_FARE_RIDES.length - explained.length).toBe(1));
it.each(explained.map((c) => [c.name, c] as const))('says what every other place says: %s', (_name, c) => {
  const data = {
    ...plain, final_fare: c.ride.final_fare_cup, tip_amount: c.ride.tip_amount, payment_method: c.ride.payment_method,
    charge: { ride: c.ride, snapshots: c.snapshots, stops: c.stops.map((stop) => stop.address) },
  };
  const html = rideReceiptHtml(withRideCharge(data) as unknown as RideReceiptData);
  const rows = [...html.matchAll(/<td[^>]*>([^<]*)<\/td>\s*<td align="right"[^>]*>([^<]*)<\/td>/g)]
    .map(([, label, value]) => [entities(label!), entities(value!)] as ReadLine);
  expect(rows).toEqual([...c.lines, ['Total cobrado', c.total]]);
  expect(sumRead(rows.slice(0, -1))).toBe(sumRead(rows.slice(-1)));
  for (const reason of c.reasons) expect(entities(html)).toContain(reason);
});

describe('a ride without a breakdown gets the short e-mail, never a 0', () => {
  const broken: [string, Record<string, unknown>][] = [
    ['an old ride', old],
    ['a payload of before 00814', { ...plain, charge: undefined }],
    ['no estimate snapshot', { ...plain, charge: { ...(plain.charge as object), snapshots: [] } }],
    ['a snapshot that is not one', { ...plain, charge: { ...(plain.charge as object), snapshots: [null, { snapshot_type: 'estimate' }] } }],
    ['no list of stops', { ...plain, charge: { ...(plain.charge as object), stops: null } }],
    ['no final fare in the breakdown', with_(plain, { final_fare_cup: null })],
    ['lines that do not add up to the charge', with_(plain, { final_fare_cup: 2300 })],
  ];
  it.each(broken)('%s', (_name, data) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(withRideCharge(data)).not.toHaveProperty('fare');
    const text = read(data);
    expect(text).toContain(`Total cobrado ${Number(data.final_fare).toLocaleString('es-CU')} CUP`);
    expect(text).toContain('El desglose está en el detalle del viaje');
    expect(text).not.toMatch(/(^|\s)[+-]?0 CUP/);
  });
});

it('a ride booked for later does not name the band of the booking', () => {
  expect(read(with_(plain, { is_scheduled: false, scheduled_at: '2026-12-20T23:00:00Z' }))).not.toContain('franja');
});

it('an address with HTML is printed, not run', () => {
  const html = rideReceiptHtml(withRideCharge({
    ...full,
    charge: { ...(full.charge as object), stops: ['<img src=x onerror=alert(1)>'] },
  }) as unknown as RideReceiptData);
  expect(html).not.toContain('<img src=x');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
});
