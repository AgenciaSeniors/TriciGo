---
{
  "title": "Verify a fraud alert and check that it was resolved",
  "date": "2026-12-19",
  "audience": "panel/admin",
  "features": [
    "panel-fraud"
  ],
  "screens": [
    "apps/admin/src/app/fraud/page.tsx"
  ]
}
---

1. Open **Anti-fraud** and choose **Unresolved**. Wait for the table. Each filter returns up to 100 alerts, newest first. The counter includes only pending alerts in that list.
2. Check the person, **Type**, **Severity** and **Date**. Widen the window if the date is hidden. Read **Details** and expand **Alert data** if available. A truncation warning means you can see only part of the record.
3. Once you have finished reviewing a pending alert, click **Resolve** in its row. You can summarize what you checked in **Resolution note**. Read the note again before clicking **Mark as resolved**.
4. Wait for confirmation and check that the row leaves **Unresolved**. In **All**, the alert appears as **Resolved** if it is still among the latest 100. Resolving an alert leaves the account balance and access unchanged.

The counter is hidden while the table loads or if the request fails. If you see an error, click **Retry**. If **All** shows 100 alerts and none are pending, the counter is hidden too. Open **Unresolved** to check for older alerts. Ask another team member to review alerts about your own account.
