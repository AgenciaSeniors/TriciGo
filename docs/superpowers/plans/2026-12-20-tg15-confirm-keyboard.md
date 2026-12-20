# TG-15 · Keyboard navigation in the confirmation dialog

## Goal and boundaries

Check whether Tab or Shift+Tab can focus a control outside
`AdminConfirmModal` while the dialog is open. Exercise the isolated
component and portal with the panel stylesheet, localized subscriber
removal labels and synthetic buttons behind it. Cover an optional input,
a disabled confirmation and both tab directions. When focus reaches a
boundary, wrap it inside the dialog. Preserve the initial focus on
Cancel, the natural order between controls, Escape, the confirmation
guard and all callbacks. Do not change the calling pages, metrics,
services, permissions, styles or user text.

## Verification commands for the reviewer

```sh
(cd apps/admin && pnpm exec vitest run --maxWorkers=1 adminConfirm motoDeportiva.screen massSends.screen riskyActions.screen panelApproveDestructive.screen)
(cd apps/admin && pnpm exec tsc --noEmit --incremental false)
pnpm check:i18n
node scripts/review-areas.mjs --base origin/master
```

Check the real keyboard path in offline Chromium in addition to the
component tests. Use no account or network calls. Record the screen
coordinates and keyboard target before and after the boundary key.

## TG-423

[Issue](https://edua56621636.atlassian.net/browse/TG-423) from
[TG-15 item 13](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=13685).

The modal portal is a sibling of the panel. On `757db753` the document
keydown listener handled Escape only. Marking a dialog as modal does
not change the browser's sequential focus order. At either end of the
dialog the next Tab movement could focus a background button.

On Tab, find the currently enabled input and buttons in this dialog.
Only wrap between the first and last at the boundaries. With one enabled
control, keep focus there. Leave the usual order to the browser between
controls. If a pending action disables the focused confirmation button,
Chromium can report that button or the document body as active. Handle
the disabled control locally and recover from the body only when a
single modal is present. Leave browser shortcuts, initial focus, Escape
and the action guard alone.

### Browser checks

In Chromium 156.0.8078.79, mount the actual component alone with the
panel stylesheet and no network. Put a synthetic button named Panel
before the portal, then append another after it. Use the subscriber
removal labels from `moto_deportiva` with the synthetic name Prueba.
Try 320 × 700 with 200% text and 1024 × 700 with 100% text, light and
dark themes, and ES, EN and PT. For each combination, toggle the optional
text input and the disabled confirmation independently.

1. Check Cancel receives initial focus. From the first enabled control,
   press Shift+Tab and expect the last enabled control. From the last,
   press Tab and expect the first. In both cases require visible focus
   and no callback. Press Escape and expect exactly one cancel callback.
2. With confirmation enabled, Tab from Cancel and press Enter on Confirm.
   Keep its synthetic callback pending. Press Tab before resolving and
   expect the first enabled control. Resolve it, wait for the confirmation
   to re-enable, then Shift+Tab back to it. Escape must cancel once.
   The action spy must record only the single intentional confirmation.

| Spanish at 1024 px, Shift+Tab from Cancel | Focus |
| --- | --- |
| [Before](../../qa/2026-12-20-tg423-confirm-keyboard-before.png) | Background button at y = 16 |
| [After](../../qa/2026-12-20-tg423-confirm-keyboard-after.png) | Confirmation button at y = 377 |

All 96 boundary checks failed on the baseline and passed after the
fix. A first pass missed the still-focused disabled button in 11 of
24 pending cases. After covering that transition, all 24 passed.
The six component regression tests cover both boundaries, disabled and
optional controls, loss of focus, cleanup and the disabled transition.
The browser run establishes the native Tab order separately from jsdom.
The synthetic component check does not cover a signed-in role or a
physical keyboard on a phone.
