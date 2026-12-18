# TG-15 · Referral amounts in the panel

Section 9 covers the four CUP amounts on the referrals page. Service tests
already cover mapping and error codes. Exercise the actual card mounted by
the page, using the screen harness, real capability checks and services,
a synthetic panel role and intercepted HTTP.

## Plan

1. Check that the operator can read all four amounts without editing. Marketing
   can edit the amounts independently of paying referrals. Check both admin roles.
2. Confirm the first save includes only changed keys. Test driver fallback and
   welcome zeros, leading zeros, discard and the values returned by the server.
3. Reject a blank, negative, fractional or out-of-range amount before any save,
   even alongside a valid edit. Accept the largest supported integer.
4. Retry a failed load, retain a draft after a refusal, and prevent duplicate
   submissions while saving. Exercise the optional read after an incomplete
   success response. Investigate missing configuration separately.
5. Run against isolated copies of master, with deliberate regressions in one
   copy only. Check the full panel suite, types, lint, translations and areas.

## Boundaries

The page, card and service involve money. Role checks involve access.
Only tests and documentation change. All values and requests are synthetic.
No live configuration, rewards or account balances are touched. The tests
cannot establish database authorization, audit history or actual payouts.
