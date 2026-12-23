---
{
  "title": "Review a business account separately from its drivers",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-businesses"
  ],
  "screens": [
    "apps/admin/src/app/businesses/page.tsx",
    "apps/admin/src/app/businesses/[id]/page.tsx"
  ]
}
---

1. Open **Businesses**, choose **Pending** and open the company row. The newest requests appear first. The **Flota** badge can appear before the account is approved.
2. Check the contact details and **Policies**. If you see **Flota — conductores**, review the invitations as well. The controls in a driver row affect only that invitation. Give a reason of at least three characters when rejecting a fleet request or invitation.
3. Use the buttons at the top for the account decision. **Approve** submits immediately. To decline, click **Reject**, enter the reason in the dialog and confirm. Check the new status next to the company name. For a company without a fleet, note down what you need first: deciding erases the **Application details**. Rejecting also erases the phone and the email. The page keeps the decision, its date and who made it.
4. For an approved account, **Suspend** opens a dialog for the reason. For a suspended account, **Reactivate** restores approved status. If the fleet status changed during review, reopen the account before deciding.

The detail page shows up to 50 employees and 20 rides. The employee count covers the rows loaded. If advancing in the company list opens an empty page, go back one page and check the filter.
