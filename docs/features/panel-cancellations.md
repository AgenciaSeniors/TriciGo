# Review repeated cancellations

The [queue](../../apps/admin/src/app/cancellations/page.tsx) groups cases by
driver and rider. It starts with pending cases, ordered by descending risk
score and then creation time. It is separate from the driver cancellation
rate report. `adminService.getCancellationReviews` reads `cancellation_reviews`.
An explicit scan runs `detect_collusion_reviews` and reloads the results.

Admins, super admins and operators can open the queue and use
`moderation.act`. Marketing has no access. The [detail page](../../apps/admin/src/app/cancellations/%5Bid%5D/page.tsx)
shows both people, signals and ride reasons. Risk is a prompt for human
review. A GPS warning or a high count alone does not establish intent.

## Confirmed decisions

- For pending or reviewed cases, `apply_collusion_sanction` accepts a dismissal,
  warning or reputation penalty and optional notes. Dismissal closes the
  case as dismissed. The other two actions mark it sanctioned and can notify
  the driver.
- Only a sanctioned case can be reversed. `reverse_collusion_sanction`
  removes the case-specific reputation event if present and marks the case
  reviewed. Use the all-cases filter to find it again. Reversing the case
  cannot retract a notification already delivered.
- Migration 00488 defines the workflow and the `admin_actions` records.
  Migration 00673 extends moderation to operators. These actions move no
  money. Audit access remains separate. See the
  [moderation capabilities](../../packages/utils/src/adminPanelAccess.ts).
