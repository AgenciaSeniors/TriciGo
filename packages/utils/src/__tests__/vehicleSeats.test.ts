import { describe, expect, it } from 'vitest';
import { fitsPassengers, MAX_SEATS, noRoomReason, SERVICE_SEATS } from '../vehicleSeats';

describe('vehicle seats (TG-478)', () => {
  it.each([
    ['moto_standard', 1], ['moto_deportiva', 1], ['triciclo_basico', 6], ['auto_standard', 4], ['auto_confort', 4],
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
    expect(noRoomReason('auto_standard', 5)).toBe('auto');
    expect(noRoomReason('auto_confort', 6)).toBe('auto');
    expect(noRoomReason('triciclo_basico', 6)).toBeNull();
    expect(noRoomReason('triciclo_basico', 7)).toBe('any');
    // A triciclo holds the maximum: it never falls short on its own. Both cars share one text.
    expect(SERVICE_SEATS.triciclo_basico).toBe(MAX_SEATS);
    expect(SERVICE_SEATS.auto_confort).toBe(SERVICE_SEATS.auto_standard);
  });
});
