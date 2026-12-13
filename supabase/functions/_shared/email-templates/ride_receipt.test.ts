import { describe, expect, it } from 'vitest';
import { rideReceiptHtml, type RideReceiptData } from './ride_receipt.ts';
import { renderTemplate } from './index.ts';

const DATA: RideReceiptData = {
  completed_at: '2026-12-12T15:30:00Z', created_at: '2026-12-12T15:00:00Z',
  pickup_address: 'Capitolio', dropoff_address: 'Vedado', driver_name: 'Test Driver',
  service_type: 'moto_standard', payment_method: 'cash', distance_km: 5, duration_minutes: 18,
  base_fare: 300, distance_charge: 1800, time_charge: 300, surge_multiplier: 1,
  discount_amount: 0, final_fare: 2400, estimated_fare: 2400,
};
function text(html: string): string {
  return html.replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ');
}
function expectTotals(body: string, amount: number): void {
  const cup = `${amount.toLocaleString('es')} CUP`;
  expect(body).toContain(`Total ${cup}`);
  expect(body).toContain(`Total cobrado: ${cup}`);
  expect(body).toContain(`Viaje completado · ${cup}`);
}

describe('ride_receipt', () => {
  it('adds the tip to all charged totals through the registered template', () => {
    const rendered = renderTemplate('ride_receipt', { ...DATA, tip_amount: 100 });
    const body = text(rendered.html);
    expect(rendered.subject).toBe('Tu recibo de viaje TriciGo');
    expect(body).toContain('Propina 100 CUP');
    expectTotals(body, 2500);
  });

  it.each([0, null, undefined])('omits the tip row and keeps the fare total for tip %s', (tip_amount) => {
    // Undefined deliberately exercises a historical payload with no tip field.
    const data = tip_amount === undefined ? DATA : { ...DATA, tip_amount };
    const body = text(rideReceiptHtml(data));
    expect(body).not.toContain('Propina');
    expectTotals(body, 2400);
  });

  it('shows the tip after the discount without subtracting the discount twice', () => {
    const body = text(rideReceiptHtml({ ...DATA, discount_amount: 300, tip_amount: 100 }));
    expect(body).toMatch(/Descuento aplicado −300 CUP.*Propina 100 CUP.*Total /);
    expectTotals(body, 2500);
  });
});
