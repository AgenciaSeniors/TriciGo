import type { TicketCategory } from '@tricigo/types';
import { cubaTimeZone } from './date';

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

/**
 * A ride in the form's list: "18 dic, 3:40 p. m. · Plaza de la Catedral", on Cuba's clock and in
 * the app's language. The hour tells apart two rides of the same day to the same place.
 */
export function ticketRideLabel(createdAt: string, place: string | null | undefined, locale = 'es'): string {
  const at = new Date(createdAt);
  if (!Number.isFinite(at.getTime())) return ticketRidePlace(place);
  const when = new Intl.DateTimeFormat(locale, {
    timeZone: cubaTimeZone(at),
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    // hourCycle, not hour12: see formatArrivalTime.
    hourCycle: 'h12',
  }).format(at);
  return `${when} · ${ticketRidePlace(place)}`;
}
