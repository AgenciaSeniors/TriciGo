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

## Browser check

[Before](../../qa/tg15/tg382-before.png) and [after](../../qa/tg15/tg382-after.png)
show the same isolated dialog in light mode. They use the Spanish labels
from the super admin route `/moto-deportiva`, without a session or real data.

Render `AdminConfirmModal` in a blank offline Chromium document using the
admin global stylesheet, Tailwind preset and the current component source.
Use `variant="danger"`, `open`, and spies for the callbacks. In each
`admin.json` use `moto_deportiva.remove_subscriber_title`,
`remove_subscriber_message`, `cancel` and `remove_subscriber`. Replace the
name with “Prueba”, then with 64 consecutive Zs. Repeat for light and dark,
es/en/pt, 320/360/1280 × 800 CSS pixels and root font sizes of 100% and 200%.

Wait for focus on the first button. Check that the cancel button starts at or
after the modal's left edge, that the last button ends inside the right edge,
and that the dialog and buttons have no horizontal overflow. At 1280 px also
check that both buttons start at the same height. Tab, Enter and Escape should
call the confirm and cancel spies once each, in that order.

| Width at 200% | ES clipped | EN clipped | PT clipped | After, all three |
| --- | ---: | ---: | ---: | ---: |
| 320 | 144 px | 139 px | 178 px | 0 px |
| 360 | 104 px | 99 px | 138 px | 0 px |

Before, 48 of 72 cases failed the geometry checks, including 12 with a
short name. All 72 passed after the change. The two new jsdom tests failed
on the old classes. They check wrapping constraints and interaction rather
than measuring pixels. Physical devices and authenticated screens are pending.

## Verification commands for the reviewer

```sh
node scripts/check-i18n-parity.mjs
cd apps/admin
pnpm exec vitest run --maxWorkers=1 adminConfirmLayout.screen motoDeportiva.screen adminErrorBannerLayout.screen actionsMenuVisibility.screen riskyActions.screen massSends.screen panelApproveDestructive.screen panelHeader.screen
pnpm exec tsc --noEmit --incremental false
```
