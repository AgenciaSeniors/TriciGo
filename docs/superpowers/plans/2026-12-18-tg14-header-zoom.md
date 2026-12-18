# TG-14 · Signed-out navigation under text enlargement

## Investigation plan

Start from f2cdfe01. Use the production build locally on /transporte,
with a synthetic backend and a clean signed-out browser. Do not edit
the shared header, CSS, login flow, theme logic or service code. The
header calls auth and notifications and maps to access. Review general
and access checks before testing. Do not submit anything or log in.

1. Measure the hydrated header in Spanish, English and Portuguese.
   Vary viewport width, text size, theme and preference source.
   Compare the initial visible controls with the available width.
2. Use keyboard navigation to open the menu, check its last link and
   return to the trigger. Record horizontal movement separately from
   document overflow. Check an ordinary font size as the control.
3. Capture the failure and its controls. Verify that any proposed
   correction preserves login, themes, menu access and vertical reach.
   Record device and deployed browser checks as pending.

## Results on f2cdfe01

Use Chromium 156 on Linux and a local production build of the public
web app with synthetic responses. Block remote requests. Select the
language, accept essential cookies only, and wait for the translated
login link. Set the root font size in CSS pixels at a fixed viewport.
This models enlarged text. Browser zoom, OS scaling, physical devices,
signed-in accounts and deployed builds still need separate runs.

### TG-212 · Offscreen controls

For each language (es, en, pt), check light and dark themes using
the system setting, then each saved preference against the opposite
system setting. Start at scrollX 0. Use 320 × 568 and widths 360,
768, 769 and 1366 at height 780. Wait for fonts and transitions.

| Root font | Views with a header control outside the viewport | Last link text outside during keyboard navigation |
| --- | --- | --- |
| 16px | 0/60 | 0/9 |
| 24px | 8/60 | 0/9 |
| 32px | 28/60 | 2/9 |

In Spanish at 360px and 32px text, the header needs 497px. Login
spans x=148..365, theme x=373..417 and the menu x=425..497.
At 769px the desktop header still needs 832px. Inspect the logo,
login, theme and menu in `apps/web/src/app/web-header.tsx`
and the padding and breakpoint rules in `apps/web/src/app/globals.css`.

- Light theme at 360px · [16px](../../qa/tg14/header-zoom/light-16.png) and [32px](../../qa/tg14/header-zoom/light-32.png)
- Dark theme at 360px · [16px](../../qa/tg14/header-zoom/dark-16.png) and [32px](../../qa/tg14/header-zoom/dark-32.png)

In system light mode for widths up to 768, focus the logo, Tab to the
menu button and press Enter. Tab through every link from /book to /blog.
All 27 runs reached /blog inside the vertical menu bounds. Shift+Tab
through all links and Enter returned to the trigger and closed the menu.
In Spanish with 32px text the last label was entirely to the left of
the screen at 320px and 360px. At 360px the [focused link](../../qa/tg14/header-zoom/last-focus.png)
had text at x=−78..−7 after horizontal scrolling. The precise offset
varies. Check the text range even when the link itself has focus.

### TG-213 · Offscreen footer links

Check the footer independently. Document width can also reflect the
header. Use a height of 960, widths 768, 769, 800, 818, 832, 900,
901, 1024, 1025 and 1366, the same three languages and three sizes.
Scroll to the footer without horizontal scrolling. Seven of 90 views
had link text beyond the right edge, all with 32px text.

| Language | Affected viewport widths | Footer scroll width |
| --- | --- | --- |
| es | 769, 800, 818, 832 | 889 |
| es | 1025 | 1081 |
| pt | 769, 800 | 818 |
| en | none | fits |

The stacked layout fits at 768. At 769 the four grid tracks in
`globals.css` must accommodate localized link labels and larger gaps.
Include the second transition at 1024/1025 in regression tests.

- Spanish at 769px · [16px](../../qa/tg14/header-zoom/footer-es-16.png) and [32px](../../qa/tg14/header-zoom/footer-es-32.png)
- Portuguese at 769px · [16px](../../qa/tg14/header-zoom/footer-pt-16.png) and [32px](../../qa/tg14/header-zoom/footer-pt-32.png)

### Repeat the geometry checks

Run in the page context after setting
`document.documentElement.style.fontSize = '32px'` (repeat at 16 and
24). After layout settles, measure once before interaction and again
after tabbing to Blog with the menu open.

```js
const textBounds = el => {
  const range = document.createRange()
  range.selectNodeContents(el)
  return range.getBoundingClientRect()
}
const outside = rect => rect.left < 0 || rect.right > innerWidth + 1
const visible = selector => [...document.querySelectorAll(selector)]
  .filter(el => el.getBoundingClientRect().width > 0)
console.log({
  scrollX,
  controls: visible('header a, header button')
    .filter(el => outside(el.getBoundingClientRect())),
  focusedText: textBounds(document.activeElement),
  footer: visible('footer a').filter(el => outside(textBounds(el)))
})
```

## Proposed corrections after review

1. Add failing browser tests for control bounds, the focused label,
   footer text and scroll position. Keep ordinary sizes as controls.
2. For TG-212 allow the signed-out actions to reflow when intrinsic
   widths exceed available space. Preserve the logo, login, theme,
   menu and tab order. Account for the actual sticky header height
   when sizing the scrollable menu. Test signed-in controls separately
   in an approved QA environment. Leave auth and notification logic intact.
3. For TG-213 test a two-by-two layout between stacked and four-column
   layouts when labels need more room. Preserve the normal desktop
   four-column arrangement and TG-49 coverage for an orphaned Legal
   group. Coordinate shared footer changes with PR #1559 before editing.
4. Retest the full matrices. Require all labels readable, all actions
   reachable, no unintended horizontal scrolling and no hidden overflow
   or reduced text sizes. Verify real browser zoom and device behavior.

## Plan review

Work ID `tg212-213-header-plan` · area `access`. The header imports
auth and notification services and calls Supabase auth. Both components
use feature flags. The personal cross-review runner is unavailable.
Independent review is pending. No verdict or product changes in this PR.
