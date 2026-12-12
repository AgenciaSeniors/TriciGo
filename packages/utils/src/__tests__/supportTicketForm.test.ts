import { describe, it, expect } from 'vitest';
import { ticketAsksForRide, ticketRidePlace } from '../supportTicketForm';

describe('ticketAsksForRide', () => {
  it('asks for the ride in ride, payment and complaint tickets', () => {
    for (const c of ['ride_issue', 'payment_issue', 'driver_complaint', 'passenger_complaint'] as const) {
      expect(ticketAsksForRide(c)).toBe(true);
    }
  });

  it('does not in the others', () => {
    for (const c of ['account_issue', 'app_bug', 'feature_request', 'other'] as const) {
      expect(ticketAsksForRide(c)).toBe(false);
    }
  });
});

describe('ticketRidePlace', () => {
  it('keeps the address up to its first comma', () => {
    expect(ticketRidePlace('Hotel Nacional, Calle O esq. 21, Vedado')).toBe('Hotel Nacional');
  });

  it('cuts a long name', () => {
    expect(ticketRidePlace('Avenida Salvador Allende entre Infanta y Belascoaín')).toBe('Avenida Salvador Allende en…');
  });

  it('a ride without a place', () => {
    expect(ticketRidePlace(null)).toBe('—');
    expect(ticketRidePlace('  ')).toBe('—');
  });
});
