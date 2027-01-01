// ============================================================
// TriciGo — a parcel of a pilot business that was not delivered: the shop and the team (TG-447, S13a)
//
// The driver's side is parcel.service.ts. The server (00873) decides everything, and works the price of a return out
// again when it is authorized. Nothing here adds up money.
// ============================================================

import { getSupabaseClient } from '../client';
import { AppError, isPostgrestTransportError, NetworkError } from '../errors';
import type { ParcelReason } from './parcel.service';

/** `return_authorized`: it is on its way back. `in_custody`: TriciGo has it. */
export type ShopParcelState = 'to_pickup' | 'on_board' | 'at_door' | 'waiting' | 'support' | 'held'
  | 'delivered' | 'return_authorized' | 'returned' | 'in_custody' | 'canceled';

export interface ParcelReturn {
  /** `authorized`: the ride back starts within a minute. `failed`: it could not be made, and can be asked for again. */
  status: 'authorized' | 'moved' | 'failed';
  basis: 'shop' | 'shop_told_support' | 'no_answer' | 'support';
  authorized_at: string;
  /** The ride back, once it started. */
  ride_id: string | null;
  /** For the admins of the business and the team. */
  fare_cup: number | null;
  covered_cup: number | null;
  /** The shop gives it to the driver when the parcel is back. Never for the team. */
  code: string | null;
  failure: string | null;
}

export interface ShopParcel {
  ride_id: string;
  kind: 'delivery' | 'return';
  /** Of a return: the shipment it brings back. */
  outbound_ride_id: string | null;
  state: ShopParcelState;
  reason: ParcelReason | 'staff' | null;
  note: string | null;
  instructions: string | null;
  reported_at: string | null;
  state_since: string | null;
  /** Seconds the shop still has to decide, while it is `waiting`. */
  wait_left_s: number | null;
  failed_contacts: number;
  return: ParcelReturn | null;
}

/** One of a list: no money and no notes. */
export interface ParcelStateRow extends Pick<ShopParcel, 'ride_id' | 'kind' | 'state' | 'outbound_ride_id'> {
  return_ride_id: string | null;
}

/** The most get_business_parcel_states takes at once. */
const MOST_STATES = 200;

export interface ReturnQuote {
  fare_cup: number;
  surge_multiplier: number;
  available_cup: number;
  /** What the balance pays now, and what the business would owe. */
  covered_cup: number;
  uncovered_cup: number;
  owed_cup: number;
  committed_cup: number;
  limit_cup: number;
  /** Over 0, the return is refused: this is what the balance, or the limit, has to grow. */
  missing_cup: number;
}

export interface AuthorizedReturn {
  return_id: string;
  status: 'authorized' | 'moved';
  fare_cup: number;
  covered_cup: number;
  return_ride_id: string | null;
  /** Somebody had asked for it already. */
  repeated: boolean;
}

export interface BusinessPending {
  owed_cup: number;
  /** Not charged yet, but it will be: a driver who already waited, or a return that was authorized. */
  committed_cup: number;
  limit_cup: number;
  /** No new shipments. After reaching the limit, only paying all of it opens them. */
  blocked: boolean;
  lines: { ride_id: string; kind: 'wait' | 'return'; amount_cup: number; paid_cup: number; created_at: string }[];
}

export interface OpenParcel {
  ride_id: string;
  corporate_account_id: string;
  business_name: string;
  kind: 'delivery' | 'return';
  state: 'at_door' | 'waiting' | 'support' | 'held';
  state_since: string;
  reported_at: string | null;
  reason: ParcelReason | 'staff' | null;
  note: string | null;
  /** How far from the destination the driver was. Null: the phone did not say. */
  report_distance_m: number | null;
  instructions: string | null;
  driver_id: string | null;
  dropoff_address: string;
  return_status: ParcelReturn['status'] | null;
  return_failure: string | null;
}

/**
 * A refusal is an AppError with status 400, a sentence for the person and the code of the server: RETURN_PRICE_CHANGED and
 * RETURN_OVER_LIMIT bring the amount in `details.about`, PARCEL_CHANGED asks to read again. After any other error
 * the server may have done it: read again, or send the same again (the same key, in a payment).
 */
async function call<T>(rpc: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabaseClient().rpc(rpc, args);
  if (!error) return data as T;
  if (isPostgrestTransportError(error)) throw new NetworkError();
  if (error.code === 'PGRST202') throw new AppError('Los envíos de negocios no están disponibles por ahora.', 'BUSINESS_UNAVAILABLE', 503);
  if (error.code === '55P03') throw new AppError('Hay otro movimiento de este envío en curso. Inténtalo de nuevo.', 'BUSINESS_BUSY', 400);
  if (/^[a-z_]+$/.test(error.details ?? '')) {
    throw new AppError(error.message, error.details.toUpperCase(), 400, error.hint ? { about: error.hint } : undefined);
  }
  throw new AppError(error.message, 'BUSINESS_PARCEL_FAILED', 500);
}

export const businessParcelService = {
  /** Null: not a shipment this person can read. */
  get: (rideId: string) => call<ShopParcel | null>('get_business_parcel', { p_ride_id: rideId }),

  /** The ones of a list that have something to say, among the shipments this person can read. */
  async getStates(rideIds: readonly string[]): Promise<ParcelStateRow[]> {
    const rows: ParcelStateRow[] = [];
    for (let from = 0; from < rideIds.length; from += MOST_STATES) {
      rows.push(...await call<ParcelStateRow[]>('get_business_parcel_states', { p_ride_ids: rideIds.slice(from, from + MOST_STATES) }));
    }
    return rows;
  },

  /** What the way back costs now, and whether it fits. For the admins of the business and the team. */
  quoteReturn: (rideId: string) => call<ReturnQuote>('get_business_return_quote', { p_ride_id: rideId }),

  /** `fareCup` is the price the person saw. Sent twice, it is one return. */
  authorizeReturn: (rideId: string, fareCup: number) =>
    call<AuthorizedReturn>('authorize_business_return', { p_ride_id: rideId, p_expected_fare_cup: fareCup, p_reason: null, p_shop_agreed: false }),

  /** What the business has not paid. For its admins and the team. */
  getPending: (accountId: string) => call<BusinessPending>('get_business_pending', { p_account_id: accountId }),

  /** From the balance of the business. `requestKey` is a uuid the screen keeps, with its amount, until it has an answer. */
  payPending: (accountId: string, amountCup: number, requestKey: string) =>
    call<BusinessPending & { repeated: boolean }>('pay_business_pending', { p_account_id: accountId, p_amount_cup: amountCup, p_request_key: requestKey }),

  /** For the panel. */
  ops: {
    list: () => call<OpenParcel[]>('admin_open_business_parcels'),

    /** `shopAgreed`: somebody of the business said yes to the person of the team. Without it, only after the half hour. */
    authorizeReturn: (rideId: string, fareCup: number, reason: string, shopAgreed: boolean) =>
      call<AuthorizedReturn>('authorize_business_return', { p_ride_id: rideId, p_expected_fare_cup: fareCup, p_reason: reason, p_shop_agreed: shopAgreed }),

    /** `from` is the state the screen shows. The driver reads `instructions`; the reason stays in the panel. */
    update: (rideId: string, from: ShopParcelState, to: 'support' | 'held', instructions: string | null, reason: string) =>
      call<ShopParcel>('admin_update_business_parcel', { p_ride_id: rideId, p_expected_state: from, p_state: to, p_instructions: instructions, p_reason: reason }),

    /** TriciGo has the parcel in its hands: the ride ends and the driver is paid. */
    take: (rideId: string, from: ShopParcelState, reason: string) =>
      call<ShopParcel>('admin_take_business_parcel', { p_ride_id: rideId, p_expected_state: from, p_reason: reason }),

    /** Only a super admin. A higher limit does not open the orders of a business that reached it. */
    setPendingLimit: (accountId: string, limitCup: number, reason: string) =>
      call<{ limit_cup: number; changed: boolean }>('admin_set_business_pending_limit', { p_account_id: accountId, p_limit_cup: limitCup, p_reason: reason }),
  },
};
