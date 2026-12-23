# Promotions and referral rewards

Admins, super admins, marketing and operators may open /promotions and
/referrals. Operators can only read them. Marketing has promotions.write
and referrals.amounts. Only admins and super admins have the pending
count capability promotions.approve and the individual payment capability
referrals.rewards. On a legacy pending row the activation control is gated
by promotions.write. Migration 00666 lets marketing publish directly.

The promotions list uses 20 rows with lookahead. Activation through
promotionService.approve checks the displayed revision. An intervening
edit requires a fresh review. The status is `promotionLinkStatus`
(@tricigo/utils): the switch, the dates (start included, end excluded)
and the uses left, the same checks as validate_promo_code. The code
performance page shows it too. Fixed discounts use CUP. Percentage and
bonus types use discount_percent against the fare. An empty use limit
allows unlimited uses. The optional notification on publication opens
a separate confirmation for eligible promotions. Manual announcement
requires a public active promotion inside its validity window with uses
remaining. Migration 00674 covers grant-only apology coupons. The form
locks this choice after creation and excludes these private coupons
from announcements.

The referral list requests 20 rows by status. referralService.getReferralStats
runs separately without that filter. The amounts card writes changes via
set_referral_amounts. Migration 00666 restricts updates to four keys and
nonnegative integer CUP values. A zero driver reward or welcome amount
uses its rider counterpart. Zero rider welcome disables that bonus.
Individual actions call admin_reward_referral or admin_invalidate_referral
for pending rows after confirmation.

For a local check, compare read-only and editable roles, a stale promotion
revision, an expired public code and a private coupon. Use synthetic rows
and stop before any actual broadcast or reward.
