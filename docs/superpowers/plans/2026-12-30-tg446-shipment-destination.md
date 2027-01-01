# TG-446 · Destination and parcel review

The independently testable part of [S10](../specs/2026-12-23-tg5-plan-review.md#slices)
follows [the parcel form](https://github.com/AgenciaSeniors/TriciGo/pull/2190).
That form returns a normalized parcel. Keep the same object and add a
destination search string and a separate optional note for the driver.
A typed address alone is insufficient to request a quote.

## Scope and tests

1. Use failing web screen tests for sending a stale draft after an operator,
   business or pickup change. Include delayed data after switching back.
2. Use the existing web groups, fields, actions and theme variables. Show
   the pickup, recipient, package and any measurements, let the operator
   correct the parcel and validate the destination against the address and
   notes limits in 00848. Use all three locales. Check keyboard focus.
3. Hand off only to the next local step. Verify that busy controls do not
   advance again. Test an empty address, long text, control characters,
   switching context and back, and a withdrawn pickup.
4. Run web screen, untranslated text, lint, type and locale checks.
   Check the layout on narrow and wide screens in both themes.

## Integration boundary

The enclosing flow owns a new context ID for every operator, shop or
parcel switch, including A to B to A. Capture it when starting each
request. Stamp the form output and the current pickup list with that ID.
A late response must retain its original ID. Discard withdrawn drafts.
The ID is a UI freshness check, never evidence of authorization.

Only the public destination text belongs in a map search. Keep the
recipient, the driver's note and all parcel fields out of the query.
The parent will resolve and confirm a point, obtain a current quote and
request explicit confirmation. No service calls, permission decisions,
storage, navigation, order submission or changes to /book are included.
The pilot remains off. S9, the route, and all sensitive integration work
still need independent review and real device checks.

## Validation

The shop and operator switch tests originally showed the previous
recipient. All 11 destination tests passed after the context check.
The web theme and untranslated text checks brought the total to 25.
Web type checking, scoped lint and locale parity passed.

In a temporary copy with #2190 at `a5125c253`, 40 checks passed across
both forms, theme, untranslated text and a temporary handoff test that
used the first form's normalized output as the parcel. In an isolated
Chromium harness the step had no horizontal overflow and accepted the
keyboard handoff in 48 combinations of ES, EN and PT, light and dark
themes, 100% and 200% text and widths of 320, 390, 768 and 1280 pixels.
These checks used synthetic inputs. Device and live-flow coverage remain
pending.

### Address display follow-up

The first CI run failed the shared address guard. A separate screen
regression also exposed a stored pickup coordinate. Use the existing
web display hook for stored pickup names and addresses, keeping the
editable destination as typed until submission. The guard passed 3/3,
the web checks 26/26 and the isolated combination with #2190 41/41.
The same 48 Chromium combinations passed on the corrected form.
