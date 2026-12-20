# TG-155 · Confirmed email in the Segments table

1. Render the actual segment list with a long synthetic address and a missing email.
   Check the desktop cell width and the separate mobile card in Chromium with
   the panel's Tailwind stylesheet. Keep requests offline.
2. Use the redesigned DataTable column width limit used on Users. Preserve the
   full original address, keyboard access on desktop, mobile wrapping and the
   existing empty marker. Never slice the data or change exports.
3. Run `pnpm exec vitest run segmentExport segmentsUnavailable` in apps/admin.
   Verify the original and fixed widths with the same address, focus the email
   using Tab, confirm that all characters are visible and leave the cell.
   Check both themes and a 360 px viewport.

Only the Segments email cell is in scope. Keep DataTable, the test-account note,
permissions, counts, segment queries and CSV generation unchanged.

## Results on 757db753 and the candidate

The new synthetic screen case first failed on the absent cell title. Capture
the rendered DOM after opening the mocked list and load it offline with the
panel's compiled Tailwind CSS. At a 1280 px viewport the desktop table had
1236 px available but needed 1628 px. At 1024 px it needed the same 1628 px
for 980 px available. With the Users column limit, the scroll width equals
the available width at both sizes. These measurements cover the Segments
content, outside the authenticated shell.

In both themes, Tab focuses the 224 px text block and reveals six lines
without internal clipping. The address is still present in the cell title.
At 360 px the mobile card wraps the full value in the available 316 px.
The screen suite checks the focus target and title, not browser layout.

The 1024 px synthetic fixture shows the [original overflow](../../qa/2026-12-20-tg441-segment-before.png),
the [bounded column](../../qa/2026-12-20-tg441-segment-after.png) and the
[full address on keyboard focus](../../qa/2026-12-20-tg441-segment-focus.png).
