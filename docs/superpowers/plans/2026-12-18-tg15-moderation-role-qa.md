# TG-15 · Moderation workflows by panel role

Section 8 covers reviews, fraud alerts and suspected collusion. Existing screen tests
check row labels and links. Exercise the actions through the real panel capability
checks, translations and API services with synthetic identities and HTTP responses.

## Test plan

1. On /reviews, verify that marketing can read without acting. Hide and show as an
   operator, checking both expected visibility values. Feature and unfeature as each
   admin role, checking the target and the fields changed. Simulate a concurrent edit
   and verify that the operator sees the refreshed row and the refusal.
2. On /fraud, cancel a draft, then resolve an alert as an operator and both admin
   roles. Verify the submitted note and the refreshed unresolved filter. Simulate
   another agent resolving it first. Check for a refusal and no duplicate submission.
3. On /cancellations/[id], confirm a warning and reverse it after the detail refreshes.
   Check the acting identity, target, level and notes. Only render these last two
   pages for the roles allowed to open them.
4. Run against deliberate regressions in a temporary copy of master and repeat on
   the unchanged reference. Run the admin suite, types, lint, i18n and review checks.

## Limits

Only tests and this plan change. Simulated HTTP cannot establish server authorization,
audit persistence, notifications or results on deployed desktop and mobile browsers.
Keep those checks open for the manual round with approved test accounts.

## Local evidence (2026-12-18)

Run `pnpm --filter @tricigo/admin exec vitest run moderationRoles.screen`.
The same 12 cases passed on the branch and in an archive of master at
`97b084b7` with only the new test added. All 12 failed in a second archive
with the following deliberate regressions applied together.

| Page | Cases | Regressions detected |
| --- | ---: | --- |
| Reviews | 5 | Offer visibility controls to marketing, send the next visibility as the expected value, skip refreshing after a conflict, target the ride instead of the review when featuring. |
| Fraud | 4 | Drop the resolution note, skip closing and refreshing after a concurrent resolution. |
| Collusion | 3 | Send the driver instead of the staff member as the actor reversing a warning. |

The suite also checks that cancelling the draft sends no request, an empty
resolution note is sent as null, and neither stale response shows success.

On the branch, `pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2`
passed 756 tests in 49 files. Admin type checking and `pnpm check:i18n`
passed. Admin lint reported zero errors and 16 warnings in unchanged files.
