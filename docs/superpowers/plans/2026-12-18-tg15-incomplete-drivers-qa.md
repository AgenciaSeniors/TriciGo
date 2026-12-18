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
