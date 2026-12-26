import { describe, expect, it } from 'vitest';
import { rideDriverReceiptHtml, type RideDriverReceiptData } from './ride_driver_receipt.ts';
import { driverFare } from '../fare-breakdown.ts';
import { isTemplateKey, renderTemplate } from './index.ts';

const DATA: RideDriverReceiptData = {
  completed_at: '2026-12-12T15:30:00Z', created_at: '2026-12-12T15:00:00Z',
  pickup_address: 'Capitolio', stops: ['Primera parada', 'Segunda parada'], dropoff_address: 'Vedado',
  service_type: 'moto_standard', payment_method: 'cash', distance_km: 5.123, duration_minutes: 18.5,
  gross_fare: 2400, commission_rate: 0.15, commission_amount: 360, tip_amount: 100, net_earnings: 2140,
};
function text(html: string): string {
  return html.replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ');
}

describe('ride_driver_receipt', () => {
  it('is registered with the driver subject and renders the driver amounts', () => {
    expect(isTemplateKey('ride_driver_receipt')).toBe(true);
    const rendered = renderTemplate('ride_driver_receipt', { ...DATA });
    expect(rendered.subject).toBe('Tu comprobante de ingreso TriciGo');
    const body = text(rendered.html);
    // The words of the driver's app and PDF (TG-332).
    expect(body).toContain('Tarifa del viaje 2,400 CUP Tarifa total 2,400 CUP Comisión plataforma (15%) -360 CUP Propina +100 CUP Te quedas con 2,140 CUP');
    expect(body).not.toContain('Gracias por viajar');
  });

  it('adds the waiting charge and the promotion subsidy that send-ride-receipt reads (TG-36)', () => {
    // 1,700 charged after a 500 discount, 200 of it for waiting; the platform paid the driver 425.
    const fare = driverFare(
      { final_fare_cup: 1700, wait_time_charge_cup: 200, tip_amount: 100 },
      { commissionCup: 255, commissionRate: 0.15, subsidyCup: 425 },
    );
    const body = text(rideDriverReceiptHtml({ ...DATA, gross_fare: 1700, net_earnings: 1545, fare }));
    expect(body).toContain('Tarifa del viaje 1,500 CUP Cargo por espera +200 CUP Tarifa total 1,700 CUP '
      + 'Comisión plataforma (15%) -255 CUP Propina +100 CUP Subsidio de la promoción +425 CUP Te quedas con 1,970 CUP');
    // Not the net without the subsidy.
    expect(body).not.toContain('1,545');
  });

  it('leaves out what is not known instead of guessing it', () => {
    const fare = driverFare({ final_fare_cup: 1700 }, { commissionCup: null, commissionRate: null, subsidyCup: 0 });
    const body = text(rideDriverReceiptHtml({ ...DATA, fare }));
    expect(body).toContain('Tarifa total 1,700 CUP');
    expect(body).not.toMatch(/Comisión plataforma|Te quedas con/);
  });

  it.each([
    ['en', 'Your TriciGo earnings receipt', 'Trip fare 2,400 CUP Total fare 2,400 CUP Platform commission (15%) -360 CUP Tip +100 CUP You keep 2,140 CUP', 'You collected the fare in cash'],
    ['pt', 'Seu comprovante de ganhos TriciGo', 'Tarifa da viagem 2,400 CUP Tarifa total 2,400 CUP Comissão da plataforma (15%) -360 CUP Gorjeta +100 CUP Você fica com 2,140 CUP', 'Você recebeu a viagem em dinheiro'],
  ])('is written in the language of the app: %s', (locale, subject, lines, cash) => {
    const rendered = renderTemplate('ride_driver_receipt', { ...DATA, locale });
    expect(rendered.subject).toBe(subject);
    expect(rendered.html).toContain(`<html lang="${locale}">`);
    const body = text(rendered.html);
    expect(body).toContain(lines);
    expect(body).toContain(cash);
    expect(body).not.toMatch(/Comisión|Propina|Efectivo|Recogida/);
  });

  it('shows the route in order, measurements, service, payment and the Cuba date', () => {
    const body = text(rideDriverReceiptHtml(DATA));
    expect(body).toMatch(/Recogida Capitolio.*Parada 1 Primera parada.*Parada 2 Segunda parada.*Destino Vedado/);
    expect(body).toContain('Distancia 5.1 km');
    expect(body).toContain('Duración 19 min');
    expect(body).toContain('Moto');
    expect(body).toContain('Método de pago: Efectivo');
    expect(body).toMatch(/12 de diciembre de 2026(?:,| a las) 11:30/);
    // Summer date also uses the same Cuba DST rules as ride_receipt.
    expect(text(rideDriverReceiptHtml({ ...DATA, completed_at: '2026-07-12T15:30:00Z' })))
      .toMatch(/12 de julio de 2026(?:,| a las) 11:30/);
  });

  it('falls back to created_at when the completion date is missing', () => {
    expect(text(rideDriverReceiptHtml({ ...DATA, completed_at: null })))
      .toMatch(/12 de diciembre de 2026(?:,| a las) 11:00/);
  });

  it('escapes every trip text, including unknown service and payment labels', () => {
    const attack = '<script>alert("x")</script>';
    const html = rideDriverReceiptHtml({
      ...DATA, pickup_address: attack, dropoff_address: attack, stops: [attack],
      service_type: attack, payment_method: attack,
    });
    expect(html).not.toContain('<script>');
    expect(html.match(/&lt;script&gt;/g)).toHaveLength(5);
  });

  it('omits the tip row for zero tip and handles an empty stop list', () => {
    const body = text(rideDriverReceiptHtml({ ...DATA, tip_amount: 0, net_earnings: 2040, stops: [] }));
    expect(body).not.toContain('Propina');
    expect(body).not.toContain('Parada');
    expect(body).toContain('Te quedas con 2,040 CUP');
  });

  it.each([
    ['cash', 'Cobraste el viaje en efectivo; la comisión se descontó de tu saldo TriciCoin.'],
    ['mixed', 'Cobraste la parte en efectivo del viaje; la comisión se descontó de tu saldo TriciCoin.'],
  ])('explains the commission deduction for %s', (payment_method, note) => {
    expect(text(rideDriverReceiptHtml({ ...DATA, payment_method }))).toContain(note);
  });

  it('does not claim that a wallet payment was collected in cash', () => {
    const body = text(rideDriverReceiptHtml({ ...DATA, payment_method: 'tricicoin' }));
    expect(body).not.toContain('Cobraste');
    expect(body).toContain('Método de pago: TriciCoin');
  });

  it('names the bicycle', () => {
    const body = text(rideDriverReceiptHtml({ ...DATA, service_type: 'bicicleta_envio' }));
    expect(body).toContain('Bicicleta');
    expect(body).not.toContain('bicicleta_envio');
  });
});

it('a ride with no recorded commission does not say that one was taken (TG-36)', () => {
  const base = {
    completed_at: '2026-12-20T15:05:00Z', created_at: '2026-12-20T14:30:00Z', pickup_address: 'A', dropoff_address: 'B',
    service_type: 'moto_standard', payment_method: 'cash', distance_km: 5, duration_minutes: 16,
    gross_fare: 1500, commission_rate: 0, commission_amount: 0, tip_amount: 0, net_earnings: 1500,
  };
  const fare = { waitCup: 0, waitMinutes: 0, fareCup: 1500, commissionCup: null, commissionPct: null, tipCup: 0, subsidyCup: 0, keepsCup: null };
  expect(rideDriverReceiptHtml({ ...base, fare } as never)).not.toContain('la comisi');
});
