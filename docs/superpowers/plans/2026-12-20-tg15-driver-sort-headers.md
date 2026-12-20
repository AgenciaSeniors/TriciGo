# TG-15 · Driver list sorting with a keyboard

## Goal and boundaries

Check the three desktop sorting controls on the driver list. Each should
be a button named by its localized column label, inside a column header.
Only the active header should expose the sort direction. Tab, Enter,
Space and pointer clicks must retain the original keys and trigger a
single sort per activation. Preserve the clickable area, focus visibility
and the icon's original colors.

Exercise the shared `SortableHeader` in an isolated table, using the
driver list's columns, translations and toggle logic. Inspect Chromium's
accessibility snapshot and keyboard behavior. Do not change the driver
page, list service, filters, roles, mobile cards, `DataTable`, color
tokens or translations. Keep all inputs synthetic and block the network.

## Verification commands for the reviewer

```sh
(cd apps/admin && pnpm exec vitest run --maxWorkers=1 driverSortHeaders driverDirectory.screen panelLists.screen panelDataComponents.screen panelPaging.screen)
(cd apps/admin && pnpm exec tsc --noEmit --incremental false)
pnpm check:i18n
node scripts/review-areas.mjs --base origin/master
```

## TG-429

[TG-429](https://edua56621636.atlassian.net/browse/TG-429) covers the
desktop controls from the [TG-15 keyboard round](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=13712).
On `757db753` the explicit button role on each `th` replaced its header
role and the English prefix leaked into the accessible names. Sorting
already worked. The fix keeps `aria-sort` on the active header and moves
activation to a native button named with the caller's localized label.

### Reproduction

1. Use the isolated table from `driverSortHeaders.screen.test.tsx` with
   the three driver column labels from the admin locale and the classes
   passed in `apps/admin/src/app/drivers/page.tsx`. Use a row of dashes.
2. Tab to the first button, press Enter and inspect the table in the
   browser's accessibility tree. Check for three column headers and one
   button per header. The button names should match the visible labels.
3. Press Space and then click that button. Repeat the sequence on the
   next two buttons using Tab to advance. Expect one callback with the
   matching key per activation, visible keyboard focus and a single
   `aria-sort` switching from ascending to descending and back.
4. Repeat in Spanish, English and Portuguese with light and dark themes.
   Check widths of 1024 px with normal text and 1280 px with the root
   font size at 200%.

### Browser evidence

Spanish accessibility snapshot excerpt after the first Enter on
[the baseline](../../qa/2026-12-20-tg429-driver-sort-before.png)

```text
    - row "Sort by Estado Sort by Rating Sort by Registro":
      - button "Sort by Estado": Estado ▲
      - button "Sort by Rating": Rating ↕
      - button "Sort by Registro": Registro ↕
```

Same step [after the fix](../../qa/2026-12-20-tg429-driver-sort-after.png)

```text
    - row "Estado Rating Registro":
      - columnheader "Estado":
        - button "Estado": Estado ▲
      - columnheader "Rating":
        - button "Rating": Rating ↕
      - columnheader "Registro":
        - button "Registro": Registro ↕
```

In offline Chromium 156, all 12 baseline configurations lacked column
headers. After the fix, all 12 exposed the three expected headers and
all 108 activations passed. The same checks and both regression tests
passed with the icon color change from #1076 at `5b8072f4` applied in a
disposable copy. The two regression tests failed on the baseline. All
54 tests across the five focused suites passed after the change.

The isolated component only imports React. The page's `panelReadService`
was neither called nor changed. This check does not cover authenticated
roles, remote sorting, screen reader speech or physical devices. Those
remain separate QA steps.
