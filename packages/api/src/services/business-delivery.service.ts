// ============================================================
// TriciGo — a shipment of a pilot business: its price and its booking (TG-445)
//
// The server sets the price (quote-business-delivery, 00846) and books it whole or not at all
// (book_business_delivery, 00848). Nothing here works out a fare or falls back to the ordinary booking:
// a business of the pilot is refused there.
// ============================================================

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

const unavailable = () => new AppError('Los envíos de negocios no están disponibles por ahora.', 'BUSINESS_UNAVAILABLE', 503);
const tooMany = () => new AppError('rate_limited', 'RATE_LIMITED', 429);

type Point = { lat: number; lng: number };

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
   * before, with other data). After any other error there may be a shipment, so the screen says that it could
   * not be confirmed and sends the same key again, never a new one.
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
    if (!error) return data as BookedDelivery;
    if (isPostgrestTransportError(error)) throw new NetworkError();
    if (error.code === 'PGRST202') throw unavailable();
    if (error.message === 'ride_rate_limited') throw tooMany();
    if (error.message === 'city_not_active') throw new AppError('city_not_active', 'CITY_NOT_ACTIVE', 400);  // getErrorMessage says it
    // Our refusals: a sentence for the person, a code in DETAIL and, sometimes, what it is about in HINT
    // (the field to correct, or whether a personal ride or a shipment is in the way).
    if (/^[a-z_]+$/.test(error.details ?? '')) {
      throw new AppError(error.message, error.details.toUpperCase(), 400, error.hint ? { about: error.hint } : undefined);
    }
    throw new AppError(error.message, 'BUSINESS_BOOKING_FAILED', 500);
  },
};
