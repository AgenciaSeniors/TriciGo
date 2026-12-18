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
