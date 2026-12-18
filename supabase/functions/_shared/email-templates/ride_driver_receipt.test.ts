import { describe, expect, it } from 'vitest';
import { rideDriverReceiptHtml, rideDriverReceiptSubject, SERVICE_LABELS as DRIVER_LABELS, type RideDriverReceiptData } from './ride_driver_receipt.ts';
import { SERVICE_LABELS as RIDER_LABELS } from './ride_receipt.ts';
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
    expect(rendered.subject).toBe(rideDriverReceiptSubject);
    const body = text(rendered.html);
    expect(body).toContain(`Tarifa cobrada ${(2400).toLocaleString('es')} CUP`);
    expect(body).toContain('Comisión de la plataforma (15 %) −360 CUP');
    expect(body).toContain('Propina 100 CUP');
    expect(body).toContain(`Tu ganancia ${(2140).toLocaleString('es')} CUP`);
    expect(body).not.toContain('Gracias por viajar');
  });

  it('shows the route in order, measurements, service, payment and the Cuba date', () => {
    const body = text(rideDriverReceiptHtml(DATA));
    expect(body).toMatch(/Origen Capitolio.*Parada 1 Primera parada.*Parada 2 Segunda parada.*Destino Vedado/);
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
    expect(body).toContain(`Tu ganancia ${(2040).toLocaleString('es')} CUP`);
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
    expect(body).toContain('Método de pago: Créditos TriciCoin');
  });

  it('names every service the rider receipt names, the bicycle included', () => {
    expect(DRIVER_LABELS).toEqual(RIDER_LABELS);
    const body = text(rideDriverReceiptHtml({ ...DATA, service_type: 'bicicleta_envio' }));
    expect(body).toContain('Bicicleta');
    expect(body).not.toContain('bicicleta_envio');
  });
});
