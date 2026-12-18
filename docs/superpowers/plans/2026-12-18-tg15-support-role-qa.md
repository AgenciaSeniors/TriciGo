# TG-15 · Support workflows by panel role

Cover the four support workflows in section 7 of TG-15 with repeatable screen tests.
The December 8–9 walkthrough left tickets and disputes open. Use the role contract from migration 00673
and the panel's existing Spanish labels. No changes to runtime code or permissions.

## Test plan

1. Render the four panel pages with the existing screen harness. Supply
   the role through the provider and use synthetic HTTP responses. Keep the capability
   checks, form handling, translations, services and Supabase client real.
2. For all four roles, answer an open ticket and close it against the status returned
   by the reply. Check that a concurrent closure refreshes the tray.
3. For marketing, check the read-only dispute view and absence of controls. For an
   operator, take a case, resolve without a refund after entering a figure, and propose
   a partial refund in a separate case. Check the requests, including expected status.
4. For both admin roles, pay a pending proposal against the displayed amount. Exercise
   an amount change between selection and confirmation. Assert that the stale proposal
   disappears and the panel offers no success message.
5. Read the incident detail and a lost-item report in marketing. For operations and
   both admin roles, investigate a review report, resolve and hide it in one call,
   then test the separate lost-item workflow of saving notes and closing a report.
6. Run the tests against deliberate regressions in a temporary copy, then against the
   unchanged pages. Run admin tests, type checks, lint, i18n and the review area check.

## Scope of the evidence

The fake HTTP backend cannot verify database authorization, the ledger, notifications,
or a deployed browser. Keep TG-15 open for the manual rounds with approved test accounts
on desktop and mobile. Do not infer a real payment from
a successful simulated request.

## Local evidence (2026-12-18)

Run `pnpm --filter @tricigo/admin test supportRoles.screen` from the repo root.
All 21 cases passed on the unchanged panel at base `97b084b7`. In a temporary
copy with the following regressions applied together, all 21 failed.

| Page | Cases | Deliberate regressions |
| --- | ---: | --- |
| Support | 5 | Close using the original status after a reply and skip the stale-ticket refresh. |
| Disputes | 8 | Show assignment to marketing and payment to operations, resolve against the old status, change proposal and confirmation amounts, and skip the stale-proposal refresh. |
| Incident detail | 4 | Give marketing action buttons and omit the request to hide a reported review on resolution. |
| Lost items | 4 | Show editing controls to marketing and discard the notes on closure. |

The temporary changes stayed out of the branch. For a failed run, compare the visible
action, the outgoing request and the response shown to the operator before attributing
the failure to the backend.
