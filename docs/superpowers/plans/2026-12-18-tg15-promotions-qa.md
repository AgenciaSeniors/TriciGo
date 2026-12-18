# TG-15 · Panel promotion lifecycle

Section 9 covers promotion creation, activation, pausing and deletion refusal.
Existing tests cover service query building and the notification dialog. Exercise
the page using real capability checks, translations and services with synthetic
auth and intercepted HTTP. Keep campaign, date-window and visual changes out.

## Plan

1. Check invalid input, code normalization, discount fields, maximum uses and
   the recorded author. Reject a duplicate and retry without losing the draft.
2. Activate the displayed revision and pause the same promotion from the row
   actions. Test marketing and both administrator roles. Simulate a concurrent
   change or pause and check that the UI follows the refreshed state.
3. Cancel a deletion and then simulate the marketing refusal from migration
   00666 for a used promotion. Verify no success message or history rewrite.
   Exercise a separate foreign key refusal without assuming all roles share
   marketing's deletion policy.
4. Check edit-form activation separately for stale overwrites. Document any
   independent failure without changing runtime behavior.
5. Compare the same test file against two isolated archives of master with
   deliberate regressions in one only. Run the full admin suite, types, lint,
   i18n and review area checks.

## Scope and limits

The page and its promotion and notification dependencies involve money and
access review. Only this plan and the new test change. Local responses cannot
prove server enforcement, discount redemption, audit persistence or device
behavior. No live codes, campaigns, broadcasts or payments are involved.
