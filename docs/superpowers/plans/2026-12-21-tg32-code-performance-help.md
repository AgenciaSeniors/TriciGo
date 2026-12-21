# TG-442 (TG-32): Recovering a code performance report

## Goal and scope

Correct the failure advice in `docs/features/panel-marketing.md` and the
admin and marketing articles under `docs/help/panel/*/difusion/estadisticas.*.md`.
Keep the Spanish panel labels in all three languages. No panel, service,
campaign or CMS changes.

## Acceptance and risks

Explain how a reader can distinguish a failed request from an empty result,
retry the affected tab and still use a successful tab. A failure on a later
page must never be reported as a partial count. Keep source codes and the
funnel period separate from the promotion and referral tables.

## Verification commands for the reviewer

1. Compare the old claim with the error, retry and empty branches in
   `apps/admin/src/app/code-performance/page.tsx`. Check the retry label in
   `packages/i18n/src/locales/es/admin.json`.
2. Run `pnpm --filter @tricigo/admin exec vitest run src/screens/__tests__/codePerformanceReads.screen.test.tsx`.
   Check the failed second page, 1,001 rows, independent tabs and retry to an empty result.
3. Run `node scripts/check-docs.mjs --base origin/master` and
   `git diff --check origin/master`. Compare both audiences in ES, EN and PT.
