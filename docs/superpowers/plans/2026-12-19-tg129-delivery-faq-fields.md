# TG-129 · Parcel details on the delivery page

## Goal

Tell a sender what to have ready. The answer to “¿Qué puedo enviar?”
lists size and weight alongside the parcel description but leaves out
the recipient's name and phone number. TG-9 already defines the rules.

## Scope and checks

1. Compare the rider app's `deliveryDraftProblems` and the web booking
   form with `deliveryFormProblems` in `packages/utils/src/deliveryForm.ts`.
   Check the existing tests for missing contact fields, blank measurements
   and invalid values. No change to any form or validator.
2. Add a regression case to `cubaPages.test.tsx` against the rendered
   delivery FAQ. Confirm the existing answer fails. Check the required
   details and the optional measurements together in the same answer.
3. Revise only the Spanish answer in `apps/web/src/lib/services-content.ts`.
   Keep the existing scope and vehicle guidance. Do not touch the booking
   links, other services, fees, distances or pricing.
4. Rerun the page and validator tests, local type and lint checks and
   locale checks. Use fixtures throughout. No actual delivery is needed.
