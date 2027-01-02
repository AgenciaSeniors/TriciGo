// ============================================================
// Whether a campaign can still carry its code (TG-142, decision D10). Copy of campaignCodeStatus and
// promotionLinkStatus in packages/utils/src (campaignCode.ts, signupPromo.ts): Edge Functions do not
// import @tricigo/utils. campaign-code.test.ts compares the two.
// ============================================================

export interface CampaignCode {
  is_active: boolean;
  is_public: boolean | null;
  grant_only: boolean | null;
  pending_approval: boolean | null;
  valid_from: string | null;
  valid_until: string | null;
  max_uses: number | null;
  current_uses: number;
}

/** The columns of promotions the rule reads. */
export const CAMPAIGN_CODE_COLUMNS =
  'is_active, is_public, grant_only, pending_approval, valid_from, valid_until, max_uses, current_uses';

export type CampaignCodeStatus = 'active' | 'private' | 'pending' | 'paused' | 'scheduled' | 'expired' | 'exhausted';

/** 'active' when a message sent at `at` can carry the code, or why not. The end is not included. */
export function campaignCodeStatus(p: CampaignCode, at: Date): CampaignCodeStatus {
  if (p.is_public === false || p.grant_only) return 'private';
  if (p.pending_approval) return 'pending';
  if (!p.is_active) return 'paused';
  const t = at.getTime();
  if (p.valid_from && new Date(p.valid_from).getTime() > t) return 'scheduled';
  if (p.valid_until && new Date(p.valid_until).getTime() <= t) return 'expired';
  if (p.max_uses != null && p.current_uses >= p.max_uses) return 'exhausted';
  return 'active';
}
