// A support ticket opened from another page (TG-18, point 8): /profile/safety
// sends to /support?category=ride_issue&ride=<id>, and /support opens its form
// with that category and, once it checked the ride is the rider's, that ride.

import type { TicketCategory } from '@tricigo/types';

/** The categories the /support form offers. */
export const SUPPORT_FORM_CATEGORIES: readonly TicketCategory[] = [
  'ride_issue',
  'payment_issue',
  'driver_complaint',
  'account_issue',
  'app_bug',
  'other',
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string) => UUID_RE.test(value);

/** The /support link that opens the form about a ride problem, with the ride when there is one. */
export function supportReportHref(rideId?: string | null): string {
  const params = new URLSearchParams({ category: 'ride_issue' });
  if (rideId && isUuid(rideId)) params.set('ride', rideId);
  return `/support?${params.toString()}`;
}

export interface SupportReportRequest {
  category: TicketCategory;
  /** A well-formed ride id. Whether it is the rider's is checked against the server. */
  rideId: string | null;
}

/**
 * What a /support URL asks the form to open with. Null when it asks for nothing
 * the form knows: an unknown category is ignored, and a ride that is not an id
 * is dropped (the form still opens with the category).
 */
export function readSupportReportRequest(search: string): SupportReportRequest | null {
  const params = new URLSearchParams(search);
  const category = params.get('category');
  if (!category || !(SUPPORT_FORM_CATEGORIES as readonly string[]).includes(category)) return null;
  const ride = params.get('ride');
  return { category: category as TicketCategory, rideId: ride && isUuid(ride) ? ride.toLowerCase() : null };
}
