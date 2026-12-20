# TG-319 — Keep keyboard focus when clearing a panel search

## Reproduce

In the local data preview, enter Vedado, tab to the clear button, press Enter
and type Playa without clicking. Clearing a controlled search unmounts the focused
button. Chromium moves focus to the document body, so the next query disappears.

## Plan

1. Render controlled FilterBar instances in a screen test. Activate the focused
   clear button and verify that its own search field receives focus. Try again
   with a new query and check that an external reset leaves unrelated focus alone.
2. Keep a ref to each search input. Focus it during explicit clearing, before
   the owner can remove the button. Preserve the original change callback and
   avoid a focus effect on empty values.
3. Repeat the keyboard and pointer paths against the synthetic data preview in
   offline Chromium. Run the panel suite, type checks, lint and locale parity.

Scope is the shared control only. Routes, data reads, role rules, pagination,
localization and filtering semantics stay unchanged.

## Browser check

On 2026-12-19 at 03:07 UTC, run the local `/preview/data` component
from `d9899c48` in offline Linux Chromium 156 with compiled panel CSS, the demo
rows, catalog translations and an anchor in place of Next Link. The harness
runs the data controls without a signed-in role or an API. At 390 and 1366 CSS px,
for each of Spanish, English and Portuguese in light and dark themes, repeat
the sequence above using Enter, Space or a click on the panel clear button.

| Version | Focus after clearing | Next query accepted |
| --- | --- | --- |
| Base | Document body | 0 of 36 |
| With input ref | Same search input | 36 of 36 |

Both captures show the same 390 px Spanish preview after typing Playa.

![Before, empty query and unfiltered rows](tg319/before.png)
![After, focused query and matching rows](tg319/after.png)

For device QA, repeat in a signed-in test list using the panel clear button.
Check mobile keyboard visibility and verify that external resets leave focus
on the activating control. Native browser search decorations are unchanged.
