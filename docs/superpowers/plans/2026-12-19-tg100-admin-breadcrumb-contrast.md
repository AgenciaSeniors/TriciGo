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

## Results

[Before](2026-12-19-tg387-before.png) and [after](2026-12-19-tg387-after.png)
show the focused and hovered link at 360 px. Both use Spanish incident labels.

| Text state | Light before | Light after | Dark before and after |
| --- | ---: | ---: | ---: |
| Link at rest or with keyboard focus | 4.284 | 7.060 | 7.803 |
| Link hovered, with or without focus | 3.005 | 5.018 | 5.917 |
| Current item | 16.198 | 16.198 | 17.271 |
| Focus outline | 3.005 | 3.005 | 5.917 |

The 48 cases passed after the change. Measure with the panel's full Tailwind
content glob, preset and global CSS, including the dark theme class on the HTML
root. Render the shared component and Next link with the item pair from
`/incidents/[id]` under the shell's `bg-surface-sunken` wrapper. In Chromium
156 offline, use reduced motion, 360 and 1280 px widths, es/en/pt, and both
themes. Check computed foreground and inherited background at rest, after Tab,
after moving the pointer over the focused link, and after blurring it while
still hovered. Check `href="/incidents"` in each state. The dark background
must resolve to #090B10. These checks do not require incident data.

## Verification commands for the reviewer

```sh
node scripts/check-i18n-parity.mjs
cd apps/admin
pnpm exec vitest run --maxWorkers=1 adminBreadcrumbContrast.screen authContrast.test.ts panelRecords.screen supportRoles.screen
pnpm exec tsc --noEmit --incremental false
```

The new light test measured both failing ratios on the base and the dark
control passed. It reads the rendered classes and resolves their colors from
the preset and globals.css. Browser measurements additionally exercise the
actual CSS cascade and focus outline. Authenticated device checks are pending.
