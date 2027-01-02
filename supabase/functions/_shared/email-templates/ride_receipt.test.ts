import { describe, expect, it } from 'vitest';
import { rideReceiptHtml, type RideReceiptData } from './ride_receipt.ts';
import { renderTemplate } from './index.ts';

/** What the database trigger sends: no lines, no language, and the generic rates of the service. */
const AUTOMATIC = {
  completed_at: '2026-12-12T15:30:00Z', created_at: '2026-12-12T15:00:00Z',
  pickup_address: 'Capitolio', dropoff_address: 'Vedado', driver_name: 'Test Driver',
  service_type: 'moto_standard', payment_method: 'cash', distance_km: 5, duration_minutes: 18,
  base_fare: 300, distance_charge: 1800, time_charge: 300, surge_multiplier: 1.7,
  discount_amount: 0, final_fare: 2400, estimated_fare: 2400,
} as RideReceiptData;

/** What send-ride-receipt adds. */
const REQUESTED: RideReceiptData = {
  ...AUTOMATIC,
  locale: 'es',
  final_fare: 24791,
  tip_amount: 100,
  stops: ['Plaza de la Revolución'],
  paid: null,
  fare: {
    lines: [
      { key: 'trip', cup: 24500 },
      { key: 'wait', cup: 291, count: 8 },
      { key: 'tip', cup: 100 },
    ],
    reasons: { band: { from: '06:00', to: '12:00' }, weather: null, zone: 'Aeropuerto José Martí', minimum: false },
  },
};

function text(html: string): string {
  return html.replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ');
}

describe('ride_receipt, sent when the ride ends', () => {
  it('says the charge, the tip and one total, and where the breakdown is', () => {
    const rendered = renderTemplate('ride_receipt', { ...AUTOMATIC, tip_amount: 100 });
    const body = text(rendered.html);
    expect(rendered.subject).toBe('Tu recibo de viaje TriciGo');
    expect(body).toContain('Precio final del viaje 2,400 CUP Propina +100 CUP Total cobrado 2,500 CUP');
    expect(body).toContain('Total cobrado: 2,500 CUP');
    expect(body).toContain('Viaje completado · 2,500 CUP');
    expect(body).toContain('El desglose está en el detalle del viaje');
    expect(rendered.html).toContain('/rides"');
    expect(body).toContain('5.0 km · 18 min');
  });

  it('never prints the generic rates, which do not add up to the charge (TG-36)', () => {
    const body = text(rideReceiptHtml(AUTOMATIC));
    // 300 + 1,800 + 300 at ×1.7 is not 2,400.
    for (const gone of ['Tarifa base', 'Distancia (', 'Tiempo (', '1,800', '×1.7', 'Mal tiempo', 'Descuento']) {
      expect(body).not.toContain(gone);
    }
  });

  it.each([0, null, undefined])('has only the total for tip %s', (tip_amount) => {
    // Undefined deliberately exercises a historical payload with no tip field.
    const body = text(rideReceiptHtml(tip_amount === undefined ? AUTOMATIC : { ...AUTOMATIC, tip_amount }));
    expect(body).not.toContain('Propina');
    expect(body).not.toContain('Precio final del viaje');
    expect(body).toContain('Total cobrado 2,400 CUP');
  });
});

describe('ride_receipt, asked for with the button (TG-36)', () => {
  it('has the lines of the price, their sum and why, without the link to the breakdown', () => {
    const { html } = renderTemplate('ride_receipt', { ...REQUESTED });
    const body = text(html);
    expect(body).toContain('Tarifa del viaje 24,500 CUP Cargo por espera (8 min) +291 CUP Propina +100 CUP Total cobrado 24,891 CUP');
    expect(body).toContain('Tarifa mínima de zona: Aeropuerto José Martí');
    expect(body).toContain('Precio de la franja de 06:00 a 12:00 (hora de Cuba)');
    expect(body).not.toContain('El desglose está');
    expect(html).not.toContain('/rides"');
    expect(body).toMatch(/Capitolio Plaza de la Revolución Vedado/);
    expect(html).toContain('<html lang="es">');
  });

  it('says how much of a mixed payment was cash', () => {
    const body = text(rideReceiptHtml({ ...REQUESTED, payment_method: 'mixed', paid: { walletCup: 20000, cashCup: 4791 } }));
    expect(body).toContain('Método de pago: Mixto: 20,000 CUP con TriciCoin + 4,791 CUP en efectivo');
  });

  it.each([
    ['en', 'Your TriciGo ride receipt', 'Trip fare 24,500 CUP Waiting charge (8 min) +291 CUP Tip +100 CUP Total charged 24,891 CUP', 'Motorcycle', 'Payment method: Cash', /December 12, 2026/],
    ['pt', 'Seu recibo de viagem TriciGo', 'Tarifa da viagem 24,500 CUP Taxa de espera (8 min) +291 CUP Gorjeta +100 CUP Total cobrado 24,891 CUP', 'Moto', 'Método de pagamento: Dinheiro', /12 de dezembro de 2026/],
  ])('is written in the language of the app: %s', (locale, subject, lines, service, payment, date) => {
    const rendered = renderTemplate('ride_receipt', { ...REQUESTED, locale });
    const body = text(rendered.html);
    expect(rendered.subject).toBe(subject);
    expect(rendered.html).toContain(`<html lang="${locale}">`);
    for (const said of [lines, service, payment]) expect(body).toContain(said);
    expect(body).toMatch(date);
    expect(body).not.toMatch(/Gracias|Conductor|Efectivo|Recibo|Propina/);
  });

  it('is in Spanish for a language it does not have', () => {
    expect(renderTemplate('ride_receipt', { ...REQUESTED, locale: 'fr' }).subject).toBe('Tu recibo de viaje TriciGo');
  });

  it('escapes every text a person wrote', () => {
    const attack = '<script>alert("x")</script>';
    const html = rideReceiptHtml({
      ...REQUESTED, pickup_address: attack, dropoff_address: attack, stops: [attack], driver_name: attack,
      service_type: attack, payment_method: attack,
      fare: { lines: REQUESTED.fare!.lines, reasons: { band: null, weather: null, zone: attack, minimum: false } },
    });
    expect(html).not.toContain('<script>');
    expect(html.match(/&lt;script&gt;/g)).toHaveLength(7);
  });
});
