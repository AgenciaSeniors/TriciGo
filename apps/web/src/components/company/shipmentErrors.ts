import { AppError } from '@tricigo/api';

/**
 * 400: the server said no, and nothing was booked. Anything else is no answer: a shipment may exist.
 * (businessDeliveryService.book)
 */
export const isRefusal = (err: unknown): err is AppError => err instanceof AppError && err.statusCode === 400;
export const codeOf = (err: unknown): string => (err instanceof AppError ? err.code : '');

/** The price is no longer worth anything: a new one is asked for, and confirmed again. */
export const PRICE_IS_OVER = ['BUSINESS_QUOTE_EXPIRED', 'BUSINESS_QUOTE_NOT_FOUND', 'BUSINESS_QUOTE_USED', 'BUSINESS_QUOTE_OTHER_PICKUP'];
/** The place changed or is out of use. */
export const PLACE_CHANGED = ['BUSINESS_QUOTE_OTHER_PICKUP', 'BUSINESS_PICKUP_NOT_AVAILABLE'];
/** This person, or the business, can no longer ask for shipments. */
export const NO_LONGER_ALLOWED = ['NOT_BUSINESS_MEMBER', 'BUSINESS_BOOKING_NOT_ALLOWED', 'BUSINESS_NOT_IN_PILOT', 'CORPORATE_NOT_APPROVED', 'CORPORATE_SERVICE_TYPE_NOT_ALLOWED'];

/** What the server says about a price or a booking, by its code: its own sentence is only in Spanish. */
const TEXTS: Record<string, { textKey: string }> = {
  BUSINESS_QUOTE_EXPIRED: { textKey: 'business_shipment.error.expired' },
  BUSINESS_QUOTE_NOT_FOUND: { textKey: 'business_shipment.error.expired' },
  BUSINESS_QUOTE_USED: { textKey: 'business_shipment.error.expired' },
  BUSINESS_QUOTE_OTHER_PICKUP: { textKey: 'business_shipment.error.place_moved' },
  BUSINESS_PICKUP_NOT_AVAILABLE: { textKey: 'business_shipment.error.place_gone' },
  BUSINESS_INSUFFICIENT_FUNDS: { textKey: 'business_shipment.error.funds' },
  BUSINESS_PARCEL_DOES_NOT_FIT: { textKey: 'business_shipment.error.does_not_fit' },
  BUSINESS_BUSY: { textKey: 'business_shipment.error.busy' },
  CORPORATE_OVER_RIDE_CAP: { textKey: 'business_shipment.error.ride_cap' },
  CORPORATE_OVER_MONTHLY_BUDGET: { textKey: 'business_shipment.error.budget' },
  DELIVERY_DETAILS_INVALID: { textKey: 'business_shipment.error.details' },
  OUTSIDE_CUBA: { textKey: 'business_shipment.error.outside' },
  TOO_FAR: { textKey: 'business_shipment.error.too_far' },
  ROUTE_UNAVAILABLE: { textKey: 'business_shipment.error.route' },
  SERVICE_NOT_AVAILABLE: { textKey: 'business_shipment.error.vehicle' },
  SERVICE_TYPE_INACTIVE: { textKey: 'business_shipment.error.vehicle' },
  NOT_BUSINESS_MEMBER: { textKey: 'business_shipment.error.not_allowed' },
  BUSINESS_BOOKING_NOT_ALLOWED: { textKey: 'business_shipment.error.not_allowed' },
  BUSINESS_NOT_IN_PILOT: { textKey: 'business_shipment.error.stopped' },
  CORPORATE_NOT_APPROVED: { textKey: 'business_shipment.error.stopped' },
  CORPORATE_SERVICE_TYPE_NOT_ALLOWED: { textKey: 'business_shipment.error.stopped' },
  BUSINESS_SHIPMENT_CHANGED: { textKey: 'business_shipment.error.changed' },
  BUSINESS_SHIPMENT_CLOSED: { textKey: 'business_shipment.error.closed' },
  BUSINESS_SHIPMENT_NOT_FOUND: { textKey: 'business_shipment.error.not_found' },
  BUSINESS_PICKED_UP: { textKey: 'business_shipment.error.picked_up' },
  BUSINESS_REQUESTER_STILL_HERE: { textKey: 'business_shipment.error.still_here' },
  BUSINESS_NOT_ADMIN: { textKey: 'business_shipment.error.not_admin' },
  BUSINESS_PENDING_LIMIT: { textKey: 'business_debt.error_limit' },
  PENDING_AMOUNT_CHANGED: { textKey: 'business_debt.error_amount' },
  NOT_CORPORATE_ADMIN: { textKey: 'business_shipment.error.not_admin' },
  PARCEL_NOT_ALLOWED: { textKey: 'business_shipment.error.not_admin' },
  PARCEL_ON_BOARD: { textKey: 'business_shipment.error.picked_up' },
  PARCEL_CHANGED: { textKey: 'business_parcel.error_changed' },
  PARCEL_IS_RETURN: { textKey: 'business_parcel.return_stuck' },
  SELF_ACTION: { textKey: 'business_parcel.error_self' },
  RETURN_PRICE_CHANGED: { textKey: 'business_parcel.error_price' },
  RETURN_OVER_LIMIT: { textKey: 'business_parcel.error_limit' },
  BUSINESS_REQUEST_CLOSED: { textKey: 'business_shipment.error.request_closed' },
  CITY_NOT_ACTIVE: { textKey: 'business_shipment.error.city' },
  FX_UNAVAILABLE: { textKey: 'business_shipment.error.later' },
  BUSINESS_UNAVAILABLE: { textKey: 'business_shipment.error.later' },
  RATE_LIMITED: { textKey: 'business_shipment.error.too_often' },
  NETWORK_ERROR: { textKey: 'business_shipment.error.network' },
};
const PERSONAL_RIDE = { textKey: 'business_shipment.error.personal_ride' };
const OTHER_SHIPMENT = { textKey: 'business_shipment.error.other_shipment' };
const FAILED = { textKey: 'business_shipment.error.generic' };

export function shipmentErrorKey(err: unknown): string {
  const code = codeOf(err);
  if (code === 'BUSINESS_REQUESTER_BUSY') return (isOtherShipment(err) ? OTHER_SHIPMENT : PERSONAL_RIDE).textKey;
  return (TEXTS[code] ?? FAILED).textKey;
}

/** One ride at a time: what is in the way is another shipment, and the page can show it. */
export const isOtherShipment = (err: unknown): boolean =>
  err instanceof AppError && err.code === 'BUSINESS_REQUESTER_BUSY' && err.details?.about === 'shipment';
