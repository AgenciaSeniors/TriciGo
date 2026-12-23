---
{
  "title": "Review repeated cancellations by the same driver and rider",
  "date": "2026-12-18",
  "audience": "panel/operador",
  "features": [
    "panel-cancellations"
  ],
  "screens": [
    "apps/admin/src/app/cancellations/page.tsx",
    "apps/admin/src/app/cancellations/[id]/page.tsx"
  ]
}
---

1. Under **Operations**, open **Anti-collusion**. In **Pending**, select the row for the driver and rider you want to review. The highest-risk cases appear first.
2. Under **Signals**, compare unexplained cancellations with those that have a valid reason. Under **The pair's cancellations**, check dates, reasons and GPS alerts. The risk level alone cannot show whether the two people acted together.
3. Once you have enough evidence, select **Dismiss**, **Warn** or **Lower rating**. The last two actions affect the driver. You can add a note before confirming. The decision is recorded and moves no money.
4. To correct a sanction, open **Sanctioned**, select the case, choose **Reverse** and confirm. Find the reviewed case under **All**. A warning already delivered to the driver cannot be recalled.

If you need the audit history, ask an admin to check the case. Operators can decide cases but cannot access the audit history.
