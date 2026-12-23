# TG-350 • Keep booking recovery actions visible with enlarged text

TG-17, item 6. Pending cross-plan review. No booking code changes.

## Goal and scope

Readers must be able to see and reach both recovery actions after a page
error, including when they double the text size. The error boundary
`apps/web/src/app/book/error.tsx` imports only React and web translations.
The area detector classifies it as dispatch. The surrounding route also
uses access and money services. Exclude the page, layout, global styles,
services, map startup, logging, wording and ride requests from the change.

1. Reproduce in an isolated copy of the real boundary with a synthetic error.
   Use both saved and system themes. Measure button edges and document width
   in all three languages. Exercise keyboard focus and the reset callback.
2. After cross-review, add focused tests for wrapping and preserved actions
   in `apps/web/src/__tests__/bookError.test.tsx`. Confirm failure on master.
3. Let the action row wrap, constrain it to its container and center each
   line. Bound horizontal padding in narrow viewports. Ensure a long label
   can wrap inside its button without cutting words when enough space exists.
   Preserve DOM order, focus visibility, the reload handler and reset handler.
4. Repeat the matrix. Require readable labels, no horizontal scrolling, visible
   keyboard focus and one reset per retry. Verify reload separately in a local
   harness. Check on a small Android phone and iPhone before reporting device
   results. Recheck route owners before implementing.

## Isolated reproduction on `513b6b3a`

In an offline Chromium page, mount BookError with an Error fixture and a
counting reset callback. Use the real web i18n module, globals.css and local
Montserrat. Set the root font size explicitly. Read each button's bounding
rectangle and the document's scroll width before interacting. Tab through
both buttons, then press Enter on Retry. Do not trigger a booking failure
on the live site. TG-153 addressed a separate WebGL startup failure.

The single flex row uses the minimum widths of both buttons plus the gap.
Centering puts the left edge of Reload outside the viewport. The right
edge of Retry also falls outside. Horizontal scrolling cannot recover the
negative starting edge. Results below are in rounded CSS pixels at a 32 px
root size. Each pair is the first button's left edge and the last button's
right edge.

| Language | 320 px wide | 360 px wide | 1366 px wide | 360 px screenshots |
| --- | ---: | ---: | ---: | --- |
| Spanish | −80 to 400 | −60 to 420 | 394 to 972 | [Light](tg350/es-light.png) · [Dark](tg350/es-dark.png) |
| English | −32 to 352 | −12 to 372 | 454 to 912 | [Light](tg350/en-light.png) · [Dark](tg350/en-dark.png) |
| Portuguese | −98 to 418 | −78 to 438 | 331 to 1035 | [Light](tg350/pt-light.png) · [Dark](tg350/pt-dark.png) |

All three languages ran with light and dark system themes and both saved
overrides against the opposing system theme. At 320 and 360 px the 24
enlarged mobile cases failed. The 36 normal-size cases (16 px root) and
12 enlarged desktop cases passed. Tab order and one reset per Enter were
preserved in all 72 cases. In a second pass at 360 × 960, each focused
button still crossed a viewport edge after 550 ms in all six system-theme
cases. A separate direct click on Reload in each language reloaded only
the local fixture.

These are component checks. They do not exercise an authenticated booking,
a real route failure, full-site layout or a physical device. Text resizing
here is a CSS root-size simulation.

## Verification commands for the reviewer

Run from the root with dependencies installed. The existing 11 WebGL
controls passed. They cover map startup and form recovery with simulated
services. They do not exercise text resizing in the error boundary.

```bash
rg -n 'flex|padding|reset|reload|retry' apps/web/src/app/book/error.tsx
printf '%s\n' apps/web/src/app/book/{error,page,layout}.tsx packages/api/src/services/{ride,wallet,customer}.service.ts | node scripts/review-areas.mjs --stdin
(cd apps/web && ../../node_modules/.bin/vitest run --maxWorkers=1 src/screens/__tests__/bookWithoutWebGl.screen.test.tsx)
```
