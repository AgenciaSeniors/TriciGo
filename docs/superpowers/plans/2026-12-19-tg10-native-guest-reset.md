# TG-10 · Guest contact after a native booking change

[Reservation 12810](https://edua56621636.atlassian.net/browse/TG-10?focusedCommentId=12810) · Initial baseline `513b6b3a`

## Goal and scope

A passenger entering a guest contact can switch to another booking mode without carrying the contact into a later request. A switch between two eligible payment methods should preserve the draft. Exercise the existing NativeGuestRideForm and in-memory ride store in a new client screen test. Use synthetic fields only and stop before submission.

## Coverage and boundaries

- The existing bookRide suite covers disabled bookings, immediate submission, validation and ride recovery. bookingSheetTg106 covers restored guest replacements. Neither checks the contact on leaving and returning to an eligible draft.
- #1669 covers driver pickup, #1752 covers web scheduling. Leave those tests, home routes, store and services unchanged.
- The enclosing route handles access, dispatch and money. No service call, dispatch, payment or SMS belongs in the new cases. Changes to the app require separate review.

## Checks

1. In Spanish, English and Portuguese, enter a contact, verify the payer notice and draft, then switch modes. Check scheduling, shared trips, company billing, both cargo types, mixed payment and the guest flag.
2. Check the form disappears and the stored contact clears. Return to the immediate personal trip and start a fresh guest entry. Both fields must be empty.
3. Switch from cash to TriciCoin as an eligible control, then explicitly select self. Check preservation and clearing respectively.
4. Remove only the automatic reset in a disposable copy. Require the new checks to fail. Restore the original component, verify equality with the baseline and run the new suite, related screens, locale parity, types and lint. Device and end-to-end guest booking checks stay open.

## Results

The disposable version without automatic cleanup kept the old contact in the draft. All 21 ineligible cases failed the null-contact assertion. The three controls passed. Restoring the original component gave 102/102 passing tests across the four suites below. Client types, lint on the new file and locale parity passed.

```sh
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 nativeGuestEligibility.screen bookRide.screen bookingSheetTg106.screen untranslatedText)
```
