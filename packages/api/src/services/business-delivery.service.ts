// ============================================================
// TriciGo — a shipment of a pilot business: its price and its booking (TG-445), and what the shop reads
// of its shipments and does with them (TG-446)
//
// The server sets the price (quote-business-delivery, 00846) and books it whole or not at all
// (book_business_delivery, 00848). Nothing here works out a fare or falls back to the ordinary booking:
// a business of the pilot is refused there. Who sees and does what is decided there too (00872): an admin,
// every shipment of the business; who asked, or follows one, that one; who left, nothing.
// ============================================================

import type { PostgrestError } from '@supabase/supabase-js';
import { getSupabaseClient } from '../client';
import { AppError, isPostgrestTransportError, NetworkError } from '../errors';

export interface BusinessQuote {
  quote_id: string;
  fare_cup: number;
  surge_multiplier: number;
  distance_m: number;
  duration_s: number;
  /** Ten minutes later, by the server's clock: compare it with serverNowMs(). */
  expires_at: string;
  /** Whether the business has the money. Never how much there is. */
  enough_funds: boolean;
}

export interface BusinessParcel {
  pickupId: string;
  dropoffAddress: string;
  recipientName: string;
  /** A Cuban mobile: it gets the delivery code, and the driver calls it. */
  recipientPhone: string;
  description: string;
  category?: string | null;
  weightKg?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  dropoffNotes?: string | null;
  instructions?: string | null;
}

export interface BookedDelivery {
  ride_id: string;
  status: string;
  fare_cup: number;
  /** It had been asked for already: this is that shipment, as it is now. */
  repeated: boolean;
}

export type BusinessShipmentState = 'active' | 'completed' | 'canceled';

export interface BusinessShipment {
  ride_id: string;
  requested_at: string;
  state: BusinessShipmentState;
  /** The step of the ride (rides.status): what cancelShipment() is told was on the screen. */
  status: string;
  requested_by: string;
  requested_by_name: string | null;
  /** They do not work there any more: somebody else follows it. */
  requester_left: boolean;
  followed_by: string | null;
  followed_by_name: string | null;
  pickup_id: string | null;
  pickup_name: string | null;
  service_type: string;
  dropoff_address: string | null;
  recipient_name: string | null;
  /** The price of the quote. */
  fare_cup: number;
  /** What was charged, and what it cost over that price. Only an admin gets them, and once there is something. */
  charged_cup: number | null;
  extra_cup: number | null;
  completed_at: string | null;
  canceled_at: string | null;
  /** For cancellationReasonText(). */
  cancellation_reason: string | null;
  can_cancel: boolean;
}

export interface BusinessShipmentDetail extends BusinessShipment {
  business_id: string;
  pickup_address: string | null;
  /** Where it goes, to ask for the same again. */
  dropoff_lat: number | null;
  dropoff_lng: number | null;
  dropoff_notes: string | null;
  recipient_phone: string | null;
  description: string | null;
  category: string | null;
  weight_kg: number | null;
  length_cm: number | null;
  width_cm: number | null;
  height_cm: number | null;
  instructions: string | null;
  /** When the search gives up, while there is no driver. It goes on with the page closed. */
  search_ends_at: string | null;
  accepted_at: string | null;
  driver_arrived_at: string | null;
  picked_up_at: string | null;
  driver: {
    name: string | null;
    /** Only while the parcel is on its way. */
    phone: string | null;
    vehicle_make: string | null;
    vehicle_model: string | null;
    vehicle_color: string | null;
    vehicle_plate: string | null;
  } | null;
  /** What the recipient says to the driver. Null once it ends. */
  delivery_code: string | null;
  pickup_photo_url: string | null;
  delivery_photo_url: string | null;
  /** The link of the recipient. Null: revoked, out of date, or no driver yet. */
  share_token: string | null;
  can_hand_over: boolean;
}

export interface BusinessShipmentFilters {
  /** Days of Cuba, YYYY-MM-DD, both included. */
  from?: string | null;
  to?: string | null;
  employeeId?: string | null;
  state?: BusinessShipmentState | null;
  pickupId?: string | null;
}

/** Where a page ended. */
export interface BusinessShipmentCursor {
  requested_at: string;
  ride_id: string;
}

export type BusinessLinkAction = 'revoke' | 'renew' | 'send';

export interface BusinessLinkAnswer {
  result: 'revoked' | 'renewed' | 'sent' | 'no_link' | 'has_link' | 'not_on_the_way' | 'too_many' | 'no_phone' | 'test_sender' | 'not_a_business_shipment';
  share_token: string | null;
}

/** What became of a request without an answer. Closed: there is no shipment, and its key can never book one. */
export type SettledRequest = { result: 'booked'; ride_id: string; status: string; fare_cup: number } | { result: 'closed' };

/** The most that one page brings (get_business_shipments). */
const LONGEST_PAGE = 200;

const unavailable = () => new AppError('Los envíos de negocios no están disponibles por ahora.', 'BUSINESS_UNAVAILABLE', 503);
const tooMany = () => new AppError('rate_limited', 'RATE_LIMITED', 429);

type Point = { lat: number; lng: number };

/** What a function of the database answered instead of its result. */
function failure(error: PostgrestError, code: string): AppError {
  if (isPostgrestTransportError(error)) return new NetworkError();
  if (error.code === 'PGRST202') return unavailable();
  if (error.message === 'ride_rate_limited') return tooMany();
  if (error.message === 'city_not_active') return new AppError('city_not_active', 'CITY_NOT_ACTIVE', 400);  // getErrorMessage says it
  // Our refusals: a sentence for the person, a code in DETAIL and, sometimes, what it is about in HINT
  // (the field to correct, whether a personal ride or a shipment is in the way, or the state it is in now).
  if (/^[a-z_]+$/.test(error.details ?? '')) {
    return new AppError(error.message, error.details.toUpperCase(), 400, error.hint ? { about: error.hint } : undefined);
  }
  return new AppError(error.message, code, 500);
}

export const businessDeliveryService = {
  /** The price of a shipment, for ten minutes. */
  async quote(accountId: string, serviceType: string, pickup: Point, dropoff: Point): Promise<BusinessQuote> {
    const { data, error } = await getSupabaseClient().functions.invoke('quote-business-delivery', {
      body: { corporate_account_id: accountId, service_type: serviceType, pickup, dropoff },
    });
    if (!error) return data as BusinessQuote;
    // Without a response the request never got an answer.
    const response = (error as { context?: unknown }).context;
    if (!(response instanceof Response)) throw new NetworkError();
    if (response.status === 429) throw tooMany();
    const said = await response.json().catch(() => null) as { error?: string; message?: string } | null;
    // A refusal brings its sentence. A 401 has none: getErrorMessage says that the session is over.
    if (said?.error && said.message) throw new AppError(said.message, said.error.toUpperCase(), 400);
    throw response.status === 404 || said?.error === 'quote_unavailable' ? unavailable()
      : new AppError('quote_failed', (said?.error ?? 'quote_failed').toUpperCase(), response.status);
  },

  /**
   * Books it. `requestKey` is a uuid the screen makes once for this shipment and keeps, with its data,
   * until it has an answer: the same key gives back the same shipment, also with a newer quote.
   *
   * An AppError with status 400 is a refusal: nothing was booked now (BUSINESS_REQUEST_CHANGED: it was
   * before, with other data; BUSINESS_REQUEST_CLOSED: settleRequest gave it up). After any other error there may
   * be a shipment, so the screen says that it could not be confirmed and sends the same key again, or asks
   * settleRequest, and never makes a new key before one of them answers.
   */
  async book(requestKey: string, quoteId: string, parcel: BusinessParcel): Promise<BookedDelivery> {
    const { data, error } = await getSupabaseClient().rpc('book_business_delivery', {
      p_request_key: requestKey,
      p_quote_id: quoteId,
      p_pickup_id: parcel.pickupId,
      p_dropoff_address: parcel.dropoffAddress,
      p_recipient_name: parcel.recipientName,
      p_recipient_phone: parcel.recipientPhone,
      p_description: parcel.description,
      p_category: parcel.category ?? null,
      p_weight_kg: parcel.weightKg ?? null,
      p_length_cm: parcel.lengthCm ?? null,
      p_width_cm: parcel.widthCm ?? null,
      p_height_cm: parcel.heightCm ?? null,
      p_dropoff_notes: parcel.dropoffNotes ?? null,
      p_instructions: parcel.instructions ?? null,
    });
    if (error) throw failure(error, 'BUSINESS_BOOKING_FAILED');
    return data as BookedDelivery;
  },

  /**
   * What became of a request whose answer got lost, before the person leaves it: its shipment, also one that ended,
   * or nothing, and then a late copy of it books nothing either. Asked again it says the same. After any error it is
   * still not known: the key and its data have to stay.
   */
  async settleRequest(accountId: string, requestKey: string): Promise<SettledRequest> {
    const { data, error } = await getSupabaseClient().rpc('settle_business_request', { p_account_id: accountId, p_request_key: requestKey });
    if (error) throw failure(error, 'BUSINESS_REQUEST_UNKNOWN');
    const settled = data as SettledRequest | null;
    if (settled?.result !== 'closed' && !(settled?.result === 'booked' && settled.ride_id)) {
      throw new AppError('settle_business_request answered something else', 'BUSINESS_REQUEST_UNKNOWN', 500);
    }
    return settled;
  },

  /** One page of the shipments of a business, newest first. `next` asks for the one after, or is null at the end. */
  async listShipments(
    accountId: string, filters: BusinessShipmentFilters = {}, after: BusinessShipmentCursor | null = null, limit = 50,
  ): Promise<{ shipments: BusinessShipment[]; next: BusinessShipmentCursor | null }> {
    const { data, error } = await getSupabaseClient().rpc('get_business_shipments', {
      p_account_id: accountId,
      p_from: filters.from ?? null,
      p_to: filters.to ?? null,
      p_employee_id: filters.employeeId ?? null,
      p_state: filters.state ?? null,
      p_pickup_id: filters.pickupId ?? null,
      p_before: after?.requested_at ?? null,
      p_before_ride: after?.ride_id ?? null,
      p_limit: limit,
    });
    if (error) throw failure(error, 'BUSINESS_SHIPMENTS_FAILED');
    const shipments = data as BusinessShipment[];
    const last = shipments[shipments.length - 1];
    const full = shipments.length >= Math.min(limit, LONGEST_PAGE);
    return { shipments, next: last && full ? { requested_at: last.requested_at, ride_id: last.ride_id } : null };
  },

  /**
   * All of them, for a file. Each page asks the server again who may read, so somebody who leaves the business
   * halfway gets an error and not half a file.
   */
  async allShipments(accountId: string, filters: BusinessShipmentFilters = {}): Promise<BusinessShipment[]> {
    const all: BusinessShipment[] = [];
    let after: BusinessShipmentCursor | null = null;
    do {
      const page = await businessDeliveryService.listShipments(accountId, filters, after, LONGEST_PAGE);
      all.push(...page.shipments);
      after = page.next;
    } while (after);
    return all;
  },

  /** One shipment, whole. BUSINESS_SHIPMENT_NOT_FOUND also when it exists and is not theirs to read. */
  async getShipment(rideId: string): Promise<BusinessShipmentDetail> {
    const { data, error } = await getSupabaseClient().rpc('get_business_shipment', { p_ride_id: rideId });
    if (error) throw failure(error, 'BUSINESS_SHIPMENT_FAILED');
    return data as BusinessShipmentDetail;
  },

  /** Whether a ride of the person who asks is a shipment of a business. */
  async isShipment(rideId: string): Promise<boolean> {
    const { data, error } = await getSupabaseClient().rpc('is_business_shipment', { p_ride_id: rideId });
    if (error) throw failure(error, 'BUSINESS_SHIPMENT_FAILED');
    return data === true;
  },

  /** An admin names who follows it, once who asked for it left: another admin, or somebody who may ask for shipments. */
  async handOverShipment(rideId: string, userId: string): Promise<{ followed_by: string | null }> {
    const { data, error } = await getSupabaseClient().rpc('hand_over_business_shipment', { p_ride_id: rideId, p_user_id: userId });
    if (error) throw failure(error, 'BUSINESS_HANDOVER_FAILED');
    return data as { followed_by: string | null };
  },

  /**
   * The link of the recipient: `revoke` it (it never works again), `renew` it after that, or `send` it once more.
   * The answer says what happened and the link there is now. Asking again after a lost answer is safe, but `send`
   * may text twice (three a day at most).
   */
  async manageLink(rideId: string, action: BusinessLinkAction): Promise<BusinessLinkAnswer> {
    const { data, error } = await getSupabaseClient().rpc('manage_business_link', { p_ride_id: rideId, p_action: action });
    if (error) throw failure(error, 'BUSINESS_LINK_FAILED');
    return data as BusinessLinkAnswer;
  },

  /**
   * Cancels it before the pickup, and the money reserved goes back. `expectedStatus` is the `status` the screen showed:
   * if it is another one now nothing is canceled, and it throws BUSINESS_SHIPMENT_CHANGED with the new one in
   * `details.about`. `changed: false` is that it was canceled already, so asking again after a lost answer is safe.
   */
  async cancelShipment(rideId: string, expectedStatus: string, reason?: string | null): Promise<{ status: 'canceled'; changed: boolean }> {
    const { data, error } = await getSupabaseClient().rpc('cancel_business_shipment', {
      p_ride_id: rideId, p_expected_status: expectedStatus, p_reason: reason ?? null,
    });
    if (error) throw failure(error, 'BUSINESS_CANCEL_FAILED');
    return data as { status: 'canceled'; changed: boolean };
  },
};
