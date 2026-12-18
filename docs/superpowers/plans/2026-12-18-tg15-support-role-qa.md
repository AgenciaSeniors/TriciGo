# TG-15 · Support tickets and disputes by panel role

Cover the first two support workflows in section 7 of TG-15 with repeatable screen tests.
The December 8–9 walkthrough left both open. Use the role contract from migration 00673
and the panel's existing Spanish labels. No changes to runtime code or permissions.

## Test plan

1. Render the real support and disputes pages with the existing screen harness. Supply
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
5. Run the tests against deliberate regressions in a temporary copy, then against the
   unchanged pages. Run admin tests, type checks, lint, i18n and the review area check.

## Scope of the evidence

The fake HTTP backend cannot verify database authorization, the ledger, notifications,
or a deployed browser. Keep TG-15 open for the manual rounds with approved test accounts,
including device coverage, incidents and lost items. Do not infer a real payment from
a successful simulated request.
