# TG-15 · Incomplete driver signups

Section 4 covers the panel list at `/incomplete-drivers`. Service tests already
check response normalization and logging arguments. Cover the interactions on
the page with the existing screen harness, real capability checks, translations
and services. Supply the role and synthetic HTTP responses.

## Plan

1. Distinguish missing, rejected and fully uploaded documents. Combine local
   search and tabs. Check accent folding, short digit fragments, counts and
   empty filter results.
2. Confirm marketing can read previous follow-up details without a logging
   action. For operators and both admin roles, simulate saving a note and
   verify the refreshed list, selected profile and exact request.
3. Exercise cancellation, a refused save, a failed refresh after a successful
   save and a shrinking final page. Distinguish missing backend support from
   ordinary load errors and recover through retry.
4. Run the same tests in two isolated archives of master, introducing
   deliberate regressions in one only. Run admin tests, types, lint, i18n
   and the review area check. Report any independent finding separately.

## Scope and limits

The route and proposed test and plan paths have no sensitive classification.
The launch-pulse service calls onboarding, which requires access review.
Only the test and this plan change. Use no dialable numbers, external links,
clipboard actions, deliveries, deployed API or real records. These local checks
cannot establish live authorization, database persistence or device behavior.

## Local evidence

Run `pnpm --filter @tricigo/admin exec vitest run incompleteDrivers.screen`.
The same file passed all 11 cases in an archive of `97b084b7` and failed all
11 in a second archive with these deliberate regressions applied together.

| Cases | Regression detected |
| ---: | --- |
| 2 | Count a rejected upload as no upload, or match a phone on only two digits. |
| 2 | Reverse the missing-function and general load error classifications. |
| 1 | Offer the logging action to marketing. |
| 3 | Ignore the selected channel when recording a note for an operator or either admin role. |
| 2 | Hide a specific refusal or omit the warning after a saved note fails to refresh. |
| 1 | Keep showing an empty last page after a signup leaves the uncontacted list. |

The successful save cases hold the response until a second click. Each observes
one simulated log request between two reads. The screen refuses an extra click
and displays the server-provided note on the refreshed history tab.

On the branch, all 11 new cases passed. The complete admin suite passed 787
tests in 52 files with `pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2`.
Admin type checking and `pnpm check:i18n` passed. Admin lint reported zero
errors and 16 warnings in unchanged files.
