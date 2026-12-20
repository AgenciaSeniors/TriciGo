# TG-15 · Check the width of admin notifications

## Scope

Exercise `AdminToastProvider` on its own with existing localized messages,
using React and the panel stylesheet in offline Chromium. Test success,
warning and a synthetic unbroken error. Require the alert, icon, and all
text to stay inside the viewport at narrow widths with enlarged text.
Keep both stacked messages visible under ordinary conditions and retain
the desktop width cap. Change only the width and wrapping rules if the
check fails. Keep timing, live announcements, colors, routes, saving,
roles, and service calls unchanged.

## Verification commands for the reviewer

```sh
(cd apps/admin && pnpm exec vitest run --maxWorkers=1 adminToast massSends.screen panelLabels.screen)
(cd apps/admin && pnpm exec tsc --noEmit --incremental false)
pnpm check:i18n
node scripts/review-areas.mjs --base origin/master
```

## TG-415

[Issue](https://edua56621636.atlassian.net/browse/TG-415) from
[TG-15 item 13](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=13626).

At `f60c0ff7`, the fixed stack had a 400 px cap regardless of viewport
width. A flex row kept its icon, gap, padding and longest word side by
side. The Spanish success message needed 299 px with 200% text. With
the original 32 px right inset it started 11 px outside a 320 px
window and 51 px outside a 280 px window.

Keep the 400 px desktop cap and also reserve room for the two narrow
side insets. Inline text can use the entire next line below the icon.
Only break a word if it would otherwise overflow. Keep the desktop
flex layout from the small breakpoint up.

### Browser check

Mount the provider around a button that calls `useToast().showToast`
with a 30 second duration. Use the actual admin stylesheet and Tailwind
preset. Block external traffic and font downloads. In Chromium
156.0.8078.79, try each of the following on a fresh page.

1. Success with `platform_config.saved`.
2. Warning with `promotions.toast_saved_inactive`.
3. Error with the word "Example" repeated six times without spaces.
4. Both success and warning from one click.

At widths of 320, 360 and 1280 CSS px with height 800, use both 100%
and 200% root text, light and dark mode and ES, EN and PT catalogs.
Check alert and child rectangles, horizontal scroll width, text, live
region and count. Check the stack stays within the viewport and never
exceeds 400 px in width. Also repeat all four scenarios at 280 × 800
with Spanish text at 200% in light mode. The component uses synthetic
events in this check. No setting, promotion or account is accessed.

| Spanish success message at 280 px, 200% text | Result |
| --- | --- |
| [Before](../../qa/2026-12-20-tg415-toast-before.png) | Most of the success icon is offscreen |
| [After](../../qa/2026-12-20-tg415-toast-after.png) | Both edges have 16 px of space |

The baseline failed 14 of 108 localized cases, 30 of 36 long error
cases and all four additional 280 px checks. The corrected component
passed all 148 checks. Two new jsdom tests failed on the baseline and
passed with the updated rules. Timer behavior and cleanup still passed.
A separate temporary copy with the color-only hunk from #1076 applied
to this component also passed the four toast tests and all four 280 px
checks. This does not validate the rest of that branch. Signed-in role
and physical phone checks remain pending.
