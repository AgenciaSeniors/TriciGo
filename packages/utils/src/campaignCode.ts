// ============================================================
// The code of a marketing campaign (TG-142, decision D10): only a code that anybody who reads the
// message can use at that moment. The panel asks when it offers the codes and when the form is sent;
// send-campaign asks again right before sending, with its own copy of this rule
// (supabase/functions/_shared/campaign-code.ts: Edge Functions do not import this package, and
// campaign-code.test.ts compares the two).
// ============================================================
import { promotionLinkStatus, type PromotionLinkInput, type PromotionLinkStatus } from './signupPromo';

export interface CampaignCodeInput extends PromotionLinkInput {
  is_public?: boolean | null;
  /** An apology coupon (00674): only the people it was given to can use it. */
  grant_only?: boolean | null;
}

export type CampaignCodeStatus = PromotionLinkStatus | 'private';

/**
 * 'active' when a campaign sent at `at` can carry the code, or why not. The start counts and the end
 * does not, like validate_promo_code. The uses are the ones of now: they can run out before `at`.
 */
export function campaignCodeStatus(p: CampaignCodeInput, at: Date): CampaignCodeStatus {
  if (p.is_public === false || p.grant_only) return 'private';
  if (p.pending_approval) return 'pending';
  return promotionLinkStatus(p, at);
}
