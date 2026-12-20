# Fraud alert review

The /fraud page uses the shared admin and operator navigation rules in
packages/utils/src/adminPanelAccess.ts. Both roles and super admins
have moderation.act. The action appears only on unresolved rows.
Marketing has no route here. There is no feature flag for this page.

fraudService.getFraudAlerts orders by creation time descending. The page
requests up to 100 rows for each filter. The unresolved tab passes
resolved=false. The other tab omits the condition. Only the latest read for the
current filter can supply the rows and summary. The summary counts
unresolved rows in that result. It stays hidden during loading and
after a failure. A full page of 100 resolved alerts also hides the
summary because older rows might still be pending. Switch to the
unresolved tab to check. See `fraudAlertReads.screen.test.tsx`.
FraudAlertDetails shows up to 500 characters per known scalar and a
collapsible record of up to 6,000 characters when extra fields occur.

caseOpsService.resolveFraudAlert trims the optional note. Migration
00673 defines ops_resolve_fraud_alert. It checks operations access,
locks the alert, rejects self-review and a second resolution, records
the reviewer, timestamp and note and adds an admin_actions entry. It
does not adjust the wallet or restrict the account. A stale response
closes the dialog and triggers a refetch. Check any retained note
before submitting a different alert.

For an offline check, use synthetic pending and resolved rows and a
failed list response. Compare the two counters, verify the retry action
and simulate an already_resolved response. The guides describe the
current page without performing a live resolution.
