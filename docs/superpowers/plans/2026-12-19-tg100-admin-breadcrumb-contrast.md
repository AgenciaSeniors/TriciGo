# TG-100 — Admin breadcrumb link contrast

## Scope and acceptance

Measure the small link and its separator on the actual shell surface. Use the
Incident detail labels with no account data, at 360 and 1280 CSS pixels. Test
light and dark modes, resting text, keyboard focus and hover. Target at least
4.5:1 for text and 3:1 for the focus indicator. Preserve link destinations,
current item semantics, contrast in dark mode and existing global theme tokens.
If confirmed, change only color classes in AdminBreadcrumb. Consumer routes,
actions, services, money, permissions and the TG-155 redesign are excluded.

## TG-387

At 16:56 UTC on December 19, the 14 px Incidents link on the panel's inherited
`--surface-sunken` background (#F6F3EE) measured 4.284:1 at rest and with Tab,
and 3.005:1 on hover. The unchanged focus outline measured 3.005:1. All 24
light cases failed the text minimum. All 24 dark controls passed.

Use neutral 600 in light mode and primary 700 for hover. Explicitly preserve
dark neutral 400 and primary 500 on hover. Keep the shell's focus outline.
Test the classes and real color tokens, the destination and the current item.
