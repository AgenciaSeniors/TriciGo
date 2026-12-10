// TG-108: one notice and one main button per step, each notice only once its fact happened.
import { describe, expect, it } from 'vitest';
import { showFinishBanner, stepEmphasis, stepTitle } from '../tripStep';

describe('stepTitle', () => {
  it('says "Llegaste" only for the arrivals the server took', () => {
    expect(stepTitle('driver_en_route', { near: true }).defaultValue).toBe('Cerca del pasajero');
    expect(stepTitle('driver_en_route', { near: false }).defaultValue).toBe('Rumbo al pasajero');
    expect(stepTitle('accepted', { near: false }).defaultValue).toBe('Viaje aceptado');
    expect(stepTitle('arrived_at_pickup', { near: false }).key).toBe('trip.eta_driver_arrived');
    expect(stepTitle('in_progress', { near: true }).defaultValue).toBe('Cerca del destino');
    expect(stepTitle('arrived_at_destination', { near: false }).defaultValue).toBe('Llegaste al destino');
  });
});

describe('showFinishBanner', () => {
  it('is not shown next to "Llegué al destino" during the trip', () => {
    expect(showFinishBanner({ status: 'in_progress', offerFinish: true, gps: 'ok', awaitingRider: false })).toBe(false);
  });

  it('is shown for an earlier step at the destination, with a fresh fix', () => {
    expect(showFinishBanner({ status: 'driver_en_route', offerFinish: true, gps: 'ok', awaitingRider: false })).toBe(true);
    expect(showFinishBanner({ status: 'driver_en_route', offerFinish: true, gps: 'stale', awaitingRider: false })).toBe(false);
  });

  it('keeps the way back while the passenger has not answered', () => {
    expect(showFinishBanner({ status: 'in_progress', offerFinish: false, gps: 'missing', awaitingRider: true })).toBe(true);
  });
});

describe('stepEmphasis', () => {
  it('steps the arrival button back when the target is known to be far', () => {
    expect(stepEmphasis({ status: 'in_progress', leg: { far: true }, finishBannerShown: false })).toBe('secondary');
    expect(stepEmphasis({ status: 'driver_en_route', leg: { far: true }, finishBannerShown: false })).toBe('secondary');
    expect(stepEmphasis({ status: 'in_progress', leg: { far: false }, finishBannerShown: false })).toBe('primary');
  });

  it('keeps "Voy en camino" and "Iniciar viaje" as the main action', () => {
    expect(stepEmphasis({ status: 'accepted', leg: { far: true }, finishBannerShown: false })).toBe('primary');
    expect(stepEmphasis({ status: 'arrived_at_pickup', leg: { far: true }, finishBannerShown: false })).toBe('primary');
  });

  it('steps back when the finish banner leads', () => {
    expect(stepEmphasis({ status: 'accepted', leg: { far: false }, finishBannerShown: true })).toBe('secondary');
  });
});
