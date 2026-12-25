import { describe, expect, it } from 'vitest';
import { fitsPassengers, MAX_SEATS, noRoomReason, SERVICE_SEATS } from '../vehicleSeats';

describe('vehicle seats (TG-478)', () => {
  it.each([
    ['moto_standard', 1], ['moto_deportiva', 1], ['triciclo_basico', 3], ['auto_standard', 4], ['auto_confort', 4],
  ])('%s takes %i', (slug, seats) => {
    expect(fitsPassengers(slug, seats)).toBe(true);
    expect(fitsPassengers(slug, seats + 1)).toBe(false);
  });

  it('a delivery, or a service without a count, is never short of seats', () => {
    for (const slug of ['mensajeria', 'triciclo_cargo', 'toString', null, undefined]) expect(fitsPassengers(slug, 6)).toBe(true);
  });

  it('nobody counted is one person', () => {
    expect(fitsPassengers('moto_standard', 0)).toBe(true);
  });

  it('says whose seats fall short, and when no vehicle helps', () => {
    expect(noRoomReason('moto_standard', 1)).toBeNull();
    expect(noRoomReason('moto_deportiva', 2)).toBe('moto');
    expect(noRoomReason('triciclo_basico', 4)).toBe('triciclo');
    expect(noRoomReason('auto_confort', 5)).toBe('any');
    // A car holds the maximum: it never falls short on its own.
    expect([SERVICE_SEATS.auto_standard, SERVICE_SEATS.auto_confort]).toEqual([MAX_SEATS, MAX_SEATS]);
  });
});
