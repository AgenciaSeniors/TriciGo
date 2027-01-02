import { describe, it, expect } from 'vitest';
import {
  tripHistoryStatus,
  isPaidTrip,
  tripHistoryQueryStatuses,
  PAID_TRIP_STATUSES,
} from '../tripHistoryStatus';

describe('tripHistoryStatus (the pill of a trip in "Viajes" and its detail)', () => {
  it('keeps a disputed trip as disputed, never as canceled', () => {
    expect(tripHistoryStatus('disputed')).toBe('disputed');
  });

  it('maps completed and canceled to themselves', () => {
    expect(tripHistoryStatus('completed')).toBe('completed');
    expect(tripHistoryStatus('canceled')).toBe('canceled');
  });

  it('shows anything else as canceled, like the screen did before', () => {
    expect(tripHistoryStatus('searching')).toBe('canceled');
    expect(tripHistoryStatus(undefined)).toBe('canceled');
  });
});

describe('isPaidTrip (whether the row shows "Ganaste")', () => {
  const at = '2026-11-22T00:23:11Z';

  it('is true for a completed trip and for a disputed one that completed', () => {
    expect(isPaidTrip({ status: 'completed', completed_at: at })).toBe(true);
    expect(isPaidTrip({ status: 'disputed', completed_at: at })).toBe(true);
  });

  it('is false for a disputed trip that never completed, so it shows no earnings from the estimate', () => {
    // valid_transitions still allows in_progress or arrived_at_destination -> disputed; such a ride was never charged.
    expect(isPaidTrip({ status: 'disputed', completed_at: null })).toBe(false);
    expect(isPaidTrip({ status: 'disputed' })).toBe(false);
  });

  it('is false for a completed trip that was never charged (a dispute opened mid-trip and then resolved)', () => {
    // Resolving a dispute sets status = 'completed' without charging, so a ride that went to
    // disputed before completing comes back as completed with no completed_at.
    expect(isPaidTrip({ status: 'completed', completed_at: null })).toBe(false);
  });

  it('is false for a canceled trip', () => {
    expect(isPaidTrip({ status: 'canceled', completed_at: null })).toBe(false);
    expect(isPaidTrip({ status: null })).toBe(false);
  });

  it('agrees with the statuses the earnings queries ask for', () => {
    expect([...PAID_TRIP_STATUSES]).toEqual(['completed', 'disputed']);
  });
});

describe('tripHistoryQueryStatuses (what the "Viajes" filter asks the server for)', () => {
  it('asks for disputed trips too under "Completado", the default filter', () => {
    expect(tripHistoryQueryStatuses(['completed'])).toEqual(['completed', 'disputed']);
  });

  it('asks for canceled trips only under "Cancelado"', () => {
    expect(tripHistoryQueryStatuses(['canceled'])).toEqual(['canceled']);
  });

  it('leaves "Todos" to the service default', () => {
    expect(tripHistoryQueryStatuses(undefined)).toBeUndefined();
  });

  it('adds disputed once when both statuses are chosen', () => {
    expect(tripHistoryQueryStatuses(['completed', 'canceled'])).toEqual(['completed', 'disputed', 'canceled']);
  });
});
