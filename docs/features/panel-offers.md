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

admin_referral_review (migration 00799) gives the page, for up to 100
rows: the referral in the other direction when two people invited each
other, the complete 24-hour periods a row has been pending, the completed
rides of the invited person that count, whether their phone was already
paid, and the amounts. For a pending row the amounts are what
admin_reward_referral would pay now. referrals.bonus_amount is only the
value stored when the code was applied: on 2026-12-23, 12 of the 33
pending rows showed 500 CUP and would have paid 1000. The page reads the
review when the reward dialog opens and again on confirm, and asks again
if anything changed. Nothing is invalidated by itself. If the review
fails, the list stays and a pending amount shows as a dash. The prize and
the welcome go into a wallet, so the list and the dialog write them in
TriciCoin; the amounts card stays in CUP.

Migration 00798 refuses to delete a promotion that a scheduled or sending
campaign uses (DETAIL promotion_in_pending_campaign). Turning it off is
always possible, and send-campaign then stops the campaign.

For a local check, compare read-only and editable roles, a stale promotion
revision, an expired public code and a private coupon. Use synthetic rows
and stop before any actual broadcast or reward.
