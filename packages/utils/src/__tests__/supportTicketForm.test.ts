import { describe, it, expect } from 'vitest';
import { ticketAsksForRide, ticketRideLabel, ticketRidePlace } from '../supportTicketForm';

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

describe('ticketRideLabel', () => {
  const plain = (label: string) => label.replace(/\s/g, ' ');
  const place = 'Plaza de la Catedral, La Habana Vieja';

  it('says the day and the hour of Cuba, so two rides of a day are not the same', () => {
    // Cuba kept UTC-4 in the winter of 2026: 19:40 UTC is 3:40 p. m.
    expect(plain(ticketRideLabel('2026-12-18T19:40:00Z', place))).toBe('18 dic, 3:40 p. m. · Plaza de la Catedral');
    expect(plain(ticketRideLabel('2026-12-18T23:05:00Z', place))).toBe('18 dic, 7:05 p. m. · Plaza de la Catedral');
    // Already the 19th in UTC, still the 18th in Cuba.
    expect(plain(ticketRideLabel('2026-12-19T03:15:00Z', place))).toBe('18 dic, 11:15 p. m. · Plaza de la Catedral');
  });

  it('follows the language of the app', () => {
    expect(plain(ticketRideLabel('2026-12-18T19:40:00Z', place, 'en'))).toBe('Dec 18, 3:40 PM · Plaza de la Catedral');
    expect(plain(ticketRideLabel('2026-12-18T19:40:00Z', place, 'pt'))).toMatch(/^18 de dez\., 3:40 PM · /);
  });

  it('a date that cannot be read leaves the place', () => {
    expect(ticketRideLabel('', place)).toBe('Plaza de la Catedral');
  });
});
