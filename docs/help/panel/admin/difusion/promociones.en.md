---
{
  "title": "Check a promotion and review a pending referral",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-offers"
  ],
  "screens": [
    "apps/admin/src/app/referrals/page.tsx",
    "apps/admin/src/app/promotions/page.tsx"
  ]
}
---

1. In **Promotions**, check the **Code**, the discount, the status and **Uses**. **Scheduled** has not started, **Expired** has ended and **No uses left** ran out of redemptions. If you see **Awaiting approval**, review the terms before clicking **Approve and activate**. If the version changed, read the new terms before deciding again.
2. In **Referrals**, select **Pending**. Check who invited whom and the bonus on that row. The summary figures are calculated separately and keep their scope when you filter the list.
3. For a valid referral due for payment, select **Reward**. The panel asks the server for the amount at that moment and says how much each person gets. If it changes before you confirm, it asks you again. **Invalidate** permanently disqualifies the referral. Check the status after the list refreshes.

**Crossed** marks both invitations when two people invited each other. The panel does not invalidate either one by itself. **Traveled?** counts the completed rides of the invited person, leaving out rides with the person who invited them. Pending days are complete 24-hour periods. Review both before you reward one.

**Referral amounts (CUP)** sets the amounts for future payments. Rate changes and individual referral decisions are separate actions. If confirmation fails, look up the current status before retrying.
