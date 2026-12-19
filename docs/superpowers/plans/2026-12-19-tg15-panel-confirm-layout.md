# TG-15 item 13 — Panel confirmation actions with enlarged text

## Scope and plan

Render AdminConfirmModal alone, using the real Moto Deportiva unsubscribe
labels and a synthetic name. Test before and after with the same panel CSS and
offline Chromium. Confirm that the modal and both actions fit at 320 and 360
CSS pixels, normal and doubled root text, while wide screens keep one row.
Check each locale and theme. Keep Cancel first and initially focused. Click
each action against spies and verify the disabled state.

Change only layout utilities if clipping is confirmed. Keep the portal, focus
behavior, handlers, pending state, permission checks and labels unchanged.
The example route imports a dispatch service, but this test does not mount it
or invoke a service. No changes in the TG-155 redesign or TG-197 metrics.

## TG-382

At 16:43 UTC on 2026-12-19, Chromium 156.0.8078.79 clipped 144 px off
the left of Cancel in Spanish at 320 × 800 with 200% root text. At 360 it
clipped 104 px. The initial focus was on Cancel. Scrolling left could not
recover it because the right-aligned flex row started outside the dialog.
A long name with no spaces also caused horizontal scrolling.

Allow the row to wrap while keeping each action within the available width.
Permit breaks inside a single long token and preserve the larger desktop
padding. Keep vertical scrolling for short screens. Verify real browser
geometry in addition to structural and interaction tests in jsdom.
