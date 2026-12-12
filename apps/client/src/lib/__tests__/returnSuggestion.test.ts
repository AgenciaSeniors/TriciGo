import { describe, expect, it } from 'vitest';
import { lastRideReturnTarget, type LastRidePlaces } from '../returnSuggestion';

// TG-83: the last ride went from El Capitolio to Calle 23 y 12 (Vedado).
const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const CORNER_23_12 = { latitude: 23.1384, longitude: -82.3978 };
const LAST_RIDE: LastRidePlaces = {
  pickup_address: 'El Capitolio, Prado',
  pickup_location: CAPITOLIO,
  dropoff_address: 'Calle 23 y 12, Vedado',
  dropoff_location: CORNER_23_12,
  dropoff_notes: 'Portón verde',
};
// Somewhere else in La Habana, far from both ends: the Plaza de la Revolución.
const PLAZA = { latitude: 23.1225, longitude: -82.3848 };

describe('lastRideReturnTarget', () => {
  it('offers the last destination when the rider is elsewhere, with its notes', () => {
    expect(lastRideReturnTarget(LAST_RIDE, PLAZA)).toEqual({
      kind: 'destination',
      address: 'Calle 23 y 12, Vedado',
      location: CORNER_23_12,
      notes: 'Portón verde',
    });
  });

  it('offers the last destination while the position is not known, as before', () => {
    expect(lastRideReturnTarget(LAST_RIDE, null)?.kind).toBe('destination');
    expect(lastRideReturnTarget(LAST_RIDE, undefined)?.address).toBe('Calle 23 y 12, Vedado');
  });

  it('at the last destination offers the way back to where that ride began, without notes', () => {
    // A few metres from the corner: the case of the report.
    const here = { latitude: 23.13845, longitude: -82.39775 };
    expect(lastRideReturnTarget(LAST_RIDE, here)).toEqual({
      kind: 'origin',
      address: 'El Capitolio, Prado',
      location: CAPITOLIO,
      notes: null,
    });
  });

  it('uses the 200 m of the minimum ride: 189 m is "at", 211 m is not', () => {
    expect(lastRideReturnTarget(LAST_RIDE, { latitude: 23.1401, longitude: -82.3978 })?.kind).toBe('origin');
    expect(lastRideReturnTarget(LAST_RIDE, { latitude: 23.1403, longitude: -82.3978 })?.kind).toBe('destination');
  });

  it('offers nothing when both ends are here (a ride too short to price)', () => {
    const shortRide = { ...LAST_RIDE, pickup_location: { latitude: 23.1386, longitude: -82.3978 } };
    expect(lastRideReturnTarget(shortRide, CORNER_23_12)).toBeNull();
  });

  it('offers nothing at the destination when the origin is not a usable place', () => {
    expect(lastRideReturnTarget({ ...LAST_RIDE, pickup_address: '  ' }, CORNER_23_12)).toBeNull();
    expect(lastRideReturnTarget({ ...LAST_RIDE, pickup_location: null }, CORNER_23_12)).toBeNull();
    // A row without its coordinates comes back as 0,0.
    expect(lastRideReturnTarget({ ...LAST_RIDE, pickup_location: { latitude: 0, longitude: 0 } }, CORNER_23_12)).toBeNull();
  });

  it('offers nothing without a usable destination, as before', () => {
    expect(lastRideReturnTarget(null, PLAZA)).toBeNull();
    expect(lastRideReturnTarget({ ...LAST_RIDE, dropoff_address: '' }, PLAZA)).toBeNull();
    expect(lastRideReturnTarget({ ...LAST_RIDE, dropoff_location: null }, PLAZA)).toBeNull();
    expect(lastRideReturnTarget({ ...LAST_RIDE, dropoff_location: { latitude: Number.NaN, longitude: -82.3978 } }, PLAZA)).toBeNull();
    expect(lastRideReturnTarget({ ...LAST_RIDE, dropoff_location: { latitude: 0, longitude: 0 } }, PLAZA)).toBeNull();
  });

  it('trims the address it shows', () => {
    expect(lastRideReturnTarget({ ...LAST_RIDE, dropoff_address: '  Calle 23 y 12, Vedado ' }, PLAZA)?.address).toBe('Calle 23 y 12, Vedado');
  });
});
