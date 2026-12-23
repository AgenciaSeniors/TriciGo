---
{
  "title": "Set up a promotion and check referral rewards",
  "date": "2026-12-23",
  "audience": "panel/marketing",
  "features": [
    "panel-offers"
  ],
  "screens": [
    "apps/admin/src/app/referrals/page.tsx",
    "apps/admin/src/app/promotions/page.tsx"
  ]
}
---

1. In **Promotions**, open the new promotion form. Enter the code, choose the type and check the dates. Fixed discounts are in CUP. A percentage bonus reduces the ride fare. Leave the maximum uses field blank for unlimited uses. In the list, **Scheduled** has not started, **Expired** has ended and **No uses left** ran out of redemptions.
2. Decide at creation whether this is an **Apology coupon**. It stays private and the choice is permanent. You can activate a promotion without waiting for administrator approval. Notifying everyone requires separate confirmation and is available only for active public promotions within their dates and with uses remaining.
3. In **Referrals**, find **Referral amounts (CUP)**. Check who receives each payment. Enter whole numbers starting at zero. In the driver fields, zero uses the corresponding rider amount. Zero for the rider welcome bonus disables it.
4. Review the changes before clicking **Save amounts**. They apply to future payments. Ask an administrator to handle individual referral decisions.

**Crossed** marks both invitations when two people invited each other. The panel does not invalidate either one by itself. **Traveled?** counts the completed rides of the invited person, leaving out rides with the person who invited them. Pending days are complete 24-hour periods.
