# TG-32 · Editing a saved place

## Goal

Help a rider save an edited address and preserve an existing Home or
Work shortcut. The guidance for a disabled Save button only describes
selecting an address in the app. The web editor can also need a fresh
selection. Its treatment of older places differs from the app after
#1615.

## Plan

1. Compare both editors, the two service calls and the shortcut rules in
   `packages/utils/src/savedPlaces.ts`. Verify the web write identity
   and ordering against the technical note.
2. Run the existing synthetic saved-location tests and a temporary
   web check for an older shortcut. Inspect the saved type with and
   without an explicit choice. Do not change the product, #1639 or
   its outstanding TG-242 review.
3. Check the current guides against the tested recovery actions. Update
   the rider articles in Spanish, English and Portuguese and correct
   the shared feature note. Avoid claims about deployed app versions.
4. Repeat the checks and validate the inventory and locale parity.
   Use synthetic inputs only. Leave physical device checks separate.
