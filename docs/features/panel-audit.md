# Panel audit history

Admins and super admins open [the audit page](../../apps/admin/src/app/audit/page.tsx)
from the system menu. Both the route and the `audit.read` capability in
[panel access](../../packages/utils/src/adminPanelAccess.ts) exclude operators
and marketing. A person recorded in an event need not be the person performing
the action. Preserve the attribution captions and the automatic event marker.

## Finding an event

The page queries `admin_actions` through `adminService.getAdminActionsPage`.
Name search helps select one account. A full UUID can be entered directly.
The selected account, action, target type and target ID are exact filters.
Dates use Cuba time. The lower bound starts at midnight and the upper bound
excludes midnight on the following day. The form rejects reversed dates.
The total comes from a separate request. Missing totals or failed lookups
cannot establish an empty history.

[Change details](../../apps/admin/src/app/audit/AuditChanges.tsx) limit the
fields displayed from each snapshot. Migration 00603 also redacts sensitive
platform settings in the audit record. Preserve the protected-field marker.
The page resolves related ledger entries separately. Matching time, actor and
amount alone cannot identify a transaction. A failed lookup can be retried
independently. The [screen tests](../../apps/admin/src/screens/__tests__/panelAudit.screen.test.tsx)
cover attribution, Cuba dates, protected fields, stale responses and evidence
links.
