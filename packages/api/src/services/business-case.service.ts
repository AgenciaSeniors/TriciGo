// ============================================================
// TriciGo — what a pilot business was charged for a shipment, its corrections and its claims (TG-447, S14)
//
// The server (00875) decides everything and adds up the money. Paying what a wait or a return cost over the reserve is
// businessParcelService.payPending: that payment is the yes of the business, and nothing charges it by itself.
// ============================================================

import { getSupabaseClient } from '../client';
import { AppError, isPostgrestTransportError, NetworkError } from '../errors';

export type BusinessClaimKind = 'lost' | 'damaged' | 'not_received' | 'charge' | 'other';
export type BusinessClaimStatus = 'open' | 'reviewing' | 'resolved' | 'rejected';

/** The money of one shipment: the same figures for the shop and for the team. */
export interface BusinessCharge {
  ride_id: string;
  business_id: string;
  reserved_cup: number;
  charged: boolean;
  /** Taken when the shipment ended. Null while it has not been charged, as `cost_cup`. */
  charged_cup: number | null;
  /** What it cost over the reserve, and what became of it. */
  extra_cup: number;
  extra_paid_cup: number;
  extra_forgiven_cup: number;
  extra_owed_cup: number;
  /** What it costs the business today, corrections included. */
  cost_cup: number | null;
  corrections: {
    amount_cup: number;
    /** It was not paid, so it is not owed any more. */
    forgiven_cup: number;
    /** It went back to the balance. */
    refunded_cup: number;
    created_at: string;
    claim_id: string | null;
    from_dispute: boolean;
    /** Only for the team. */
    reason: string | null;
    corrected_by: string | null;
  }[];
}

export interface BusinessClaim {
  claim_id: string;
  ride_id: string;
  kind: BusinessClaimKind;
  description: string;
  status: BusinessClaimStatus;
  opened_by_name: string | null;
  created_at: string;
  /** What TriciGo answered. */
  answer: string | null;
  closed_at: string | null;
  dropoff_address: string | null;
}

/** A claim as the team reads it. */
export interface OpsBusinessClaim extends BusinessClaim {
  business_id: string;
  business_name: string;
  opened_by: string;
  opened_by_phone: string | null;
  handled_by: string | null;
  driver_id: string | null;
}

export interface BusinessCorrection {
  amount_cup: number;
  forgiven_cup: number;
  refunded_cup: number;
  cost_cup: number;
  repeated: boolean;
}

/**
 * A refusal is an AppError with status 400, a sentence for the person and the code of the server: BUSINESS_COST_CHANGED and
 * CORRECTION_OVER_COST bring what the shipment costs now in `details.about`, CLAIM_CHANGED asks to read again. After any
 * other error the server may have done it: send the same again, with the same key.
 */
async function call<T>(rpc: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabaseClient().rpc(rpc, args);
  if (!error) return data as T;
  if (isPostgrestTransportError(error)) throw new NetworkError();
  if (error.code === 'PGRST202') throw new AppError('Los envíos de negocios no están disponibles por ahora.', 'BUSINESS_UNAVAILABLE', 503);
  if (/^[a-z_]+$/.test(error.details ?? '')) {
    throw new AppError(error.message, error.details.toUpperCase(), 400, error.hint ? { about: error.hint } : undefined);
  }
  throw new AppError(error.message, 'BUSINESS_CASE_FAILED', 500);
}

export const businessCaseService = {
  /** For the admins of the business and the team. */
  getCharge: (rideId: string) => call<BusinessCharge>('get_business_charge', { p_ride_id: rideId }),

  /** `claimId` is a uuid the screen keeps, with its text, until it has an answer: sent twice, it is one claim. */
  openClaim: (rideId: string, kind: BusinessClaimKind, description: string, claimId: string) =>
    call<{ claim_id: string; status: BusinessClaimStatus; created_at: string; repeated: boolean }>('open_business_claim',
      { p_ride_id: rideId, p_kind: kind, p_description: description, p_claim_id: claimId }),

  /** All of them for an admin. For anybody else, the ones of the shipments they follow. The newest first. */
  listClaims: (accountId: string, rideId: string | null = null) =>
    call<BusinessClaim[]>('get_business_claims', { p_account_id: accountId, p_ride_id: rideId }),

  /** For the panel. */
  ops: {
    /** The ones without an answer, the oldest first; or all the ones of one shipment. */
    listClaims: (rideId: string | null = null) => call<OpsBusinessClaim[]>('ops_business_claims', { p_ride_id: rideId }),

    /** `from` is the status the panel shows. The business reads the answer. No money moves: for that, `correct`. */
    answerClaim: (claimId: string, from: BusinessClaimStatus, to: 'reviewing' | 'resolved' | 'rejected', answer: string | null) =>
      call<{ claim_id: string; status: BusinessClaimStatus }>('ops_answer_business_claim',
        { p_claim_id: claimId, p_expected_status: from, p_status: to, p_answer: answer }),

    /**
     * The shipment costs `amountCup` less: what the business had not paid is forgiven, and the rest goes back to its
     * balance. Only an admin. `costCup` is what the screen shows, and `requestKey` a uuid it keeps until it has an answer.
     */
    correct: (rideId: string, amountCup: number, costCup: number, reason: string, requestKey: string, claimId: string | null = null) =>
      call<BusinessCorrection>('admin_correct_business_charge', {
        p_ride_id: rideId, p_amount_cup: amountCup, p_expected_cost_cup: costCup, p_reason: reason, p_request_key: requestKey, p_claim_id: claimId,
      }),
  },
};
