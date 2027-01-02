import type { TFunction } from 'i18next';
import type { CorporateAccount } from '@tricigo/types';
import { corporateAllowedKinds, corporateRideRefusal, formatCUP } from '@tricigo/utils';

/**
 * A company pays the ride (TG-486): why it would not, in the rider's language, next to the button and
 * before the request. The limits the phone can read are judged here, with the rule createRide and the
 * server apply (corporateRideRefusal). The rest is what the server answered to the last request.
 */
type RefusalKind = 'unavailable' | 'pilot' | 'budget' | 'balance' | 'policy';

/** By the codes of createRide's own check and of the server (tg_rides_validate_corporate, 00625, 00722 and 00840). */
const REFUSAL_KINDS: Record<string, RefusalKind> = {
  ACCOUNT_NOT_APPROVED: 'unavailable',
  CORPORATE_NOT_APPROVED: 'unavailable',
  CORPORATE_NOT_FOUND: 'unavailable',
  NOT_AN_EMPLOYEE: 'unavailable',
  CORPORATE_NOT_EMPLOYEE: 'unavailable',
  CORPORATE_PILOT_ONLY: 'pilot',
  EXCEEDS_MONTHLY_BUDGET: 'budget',
  CORPORATE_OVER_MONTHLY_BUDGET: 'budget',
  CORPORATE_INSUFFICIENT_BALANCE: 'balance',
  EXCEEDS_RIDE_CAP: 'policy',
  CORPORATE_OVER_RIDE_CAP: 'policy',
  SERVICE_TYPE_NOT_ALLOWED: 'policy',
  DELIVERY_NOT_ALLOWED: 'policy',
  CORPORATE_SERVICE_TYPE_NOT_ALLOWED: 'policy',
  OUTSIDE_ALLOWED_HOURS: 'policy',
};

/** What a refused request says about the company, or null when it is not about the company. */
export function corporateRefusalKind(code: string): RefusalKind | null {
  return REFUSAL_KINDS[code] ?? null;
}

export interface PayerProblem {
  text: string;
  /** Asking again gives the same answer: the button is off until something changes. */
  blocks: boolean;
}

export function corporatePayerProblem(
  { payer, accounts, loaded, pilotIds, refusal, balance, ride }: {
    payer: { id: string; name: string } | null;
    accounts: readonly CorporateAccount[];
    /** The list was read. An empty one before that means nothing. */
    loaded: boolean;
    pilotIds: readonly string[];
    refusal: { accountId: string; code: string; fareCup: number } | null;
    /** What the company's wallet has, when this person may read it (only its administrators do). */
    balance: { accountId: string; free: number } | null;
    /** `serviceType`: the vehicle, also for a delivery. `at`: when the ride is for. `fareCup`: the whole
     *  price, which is what the company's limits are about. `discounted`: the button shows less. */
    ride: { serviceType: string; isDelivery: boolean; fareCup: number; discounted: boolean; at: number };
  },
  t: TFunction,
): PayerProblem | null {
  if (!payer) return null;
  // Every reason names the company: whoever reads why also reads who was going to pay.
  const company = payer.name;
  if (pilotIds.includes(payer.id)) return { text: t('rider:corporate.refusal_pilot', { company }), blocks: true };
  const account = accounts.find((a) => a.id === payer.id);
  if (loaded && !account) return { text: t('rider:corporate.refusal_unavailable', { company }), blocks: true };

  const fare = ride.discounted ? t('rider:corporate.fare_before_discount', { amount: formatCUP(ride.fareCup) }) : formatCUP(ride.fareCup);
  if (account) {
    const kinds = () => corporateAllowedKinds(account.allowed_service_types)
      .map((kind) => t(`rider:service_type.${kind}`, { defaultValue: kind })).join(', ');
    switch (corporateRideRefusal(account, {
      service_type: ride.serviceType, ride_mode: ride.isDelivery ? 'cargo' : 'passenger', fareTrc: ride.fareCup, at: ride.at,
    })) {
      case 'DELIVERY_NOT_ALLOWED':
        return { text: t('rider:corporate.refusal_delivery', { company, kinds: kinds() }), blocks: true };
      case 'SERVICE_TYPE_NOT_ALLOWED':
        return {
          text: t('rider:corporate.refusal_vehicle', { company, service: t(`rider:service_type.${ride.serviceType}`, { defaultValue: ride.serviceType }), kinds: kinds() }),
          blocks: true,
        };
      case 'EXCEEDS_RIDE_CAP':
        return { text: t('rider:corporate.refusal_cap', { company, fare, cap: formatCUP(account.per_ride_cap_trc) }), blocks: true };
      case 'EXCEEDS_MONTHLY_BUDGET':
        return { text: t('rider:corporate.refusal_budget', { company, fare, left: formatCUP(budgetLeft(account) ?? 0) }), blocks: true };
      case 'OUTSIDE_ALLOWED_HOURS':
        return {
          text: t('rider:corporate.refusal_hours', { company, from: account.allowed_hours_start!.slice(0, 5), until: account.allowed_hours_end!.slice(0, 5) }),
          blocks: true,
        };
    }
  }

  // The company may have been topped up since, so these do not turn the button off: the tap asks the server.
  const said = refusal?.accountId === payer.id && refusal.fareCup === ride.fareCup ? corporateRefusalKind(refusal.code) : null;
  // Whoever may read the balance is the one who can top it up.
  const free = balance?.accountId === payer.id ? balance.free : null;
  if (said === 'balance' || (free !== null && ride.fareCup > free)) {
    return { text: free === null ? t('rider:corporate.refusal_balance', { company }) : t('rider:corporate.refusal_balance_admin', { company }), blocks: false };
  }
  if (said === 'budget') return { text: t('rider:corporate.refusal_budget_in_use', { company }), blocks: false };
  if (said === 'unavailable') return { text: t('rider:corporate.refusal_unavailable', { company }), blocks: false };
  if (said === 'policy') return { text: t('rider:corporate.refusal_policy', { company }), blocks: false };
  return null;
}

/** What is left of the company's month, null when it set no budget. */
export function budgetLeft(company: Pick<CorporateAccount, 'monthly_budget_trc' | 'current_month_spent'>): number | null {
  return company.monthly_budget_trc > 0 ? Math.max(0, company.monthly_budget_trc - company.current_month_spent) : null;
}
