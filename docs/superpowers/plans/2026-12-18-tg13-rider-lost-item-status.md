# TG-13 item 7 — Lost item status in the rider's ride detail

## Plan

Start at `f2cdfe01` with a completed passenger ride. The existing [form tests](../../../apps/client/src/screens/__tests__/riderReportForms.screen.test.tsx) cover reporting a loss. This pass checks the rider's view of an existing report in history, separate from shipment proof, the driver inbox and panel handling.

1. Drive the [detail screen](../../../apps/client/app/ride/[id].tsx) through the real [read service](../../../packages/api/src/services/lost-item.service.ts) with fictional HTTP responses. Verify the selected ride, newest report, category, status and visibility of the report action.
2. Check disclosure of the return location when confirmed, unfinished or closed reports, a missing record and recovery after reopening. Separately probe a failed read and focus refresh.
3. Run temporary regressions in an isolated copy, then focused tests, the client suite, types, lint, i18n and the PR gate. Document any distinct failures in Jira and the automated findings log.

The route imports access, money and dispatch services. Only tests and documentation are planned. No report submission, driver action, dispute handling, real location, fee, account operation, live service or runtime change is in scope.
