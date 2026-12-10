import type { TicketCategory } from '@tricigo/types';

/**
 * The ticket form asks which ride the problem is about for these categories (TG-94): support had to
 * ask it in every ride, payment or complaint ticket. The ride is optional; the server accepts only a
 * ride of the person's own (tg_support_tickets_client_guard, 00653).
 */
export const TICKET_RIDE_CATEGORIES: readonly TicketCategory[] = [
  'ride_issue',
  'payment_issue',
  'driver_complaint',
  'passenger_complaint',
];

/** How many recent rides the form offers. */
export const TICKET_RIDE_CHOICES = 5;

export function ticketAsksForRide(category: TicketCategory): boolean {
  return TICKET_RIDE_CATEGORIES.includes(category);
}

/** A short name for a ride's place in a chip: the address up to its first comma, at most 28 characters. */
export function ticketRidePlace(address: string | null | undefined): string {
  const first = (address ?? '').split(',')[0]?.trim() ?? '';
  if (!first) return '—';
  return first.length > 28 ? `${first.slice(0, 27).trimEnd()}…` : first;
}
