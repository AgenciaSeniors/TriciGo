# TG-453 · Show a readable title for every admin blog row

## Objective and limits

A marketing user must be able to identify drafts with missing translations in the desktop Blog table, the full cell tooltip and the mobile card. This is a read-only display fix. Start from 757db753eb238a9b4182af479222f184b8bc2e11. Obtain an independent access plan review before editing the page. Revalidate the head, base and ownership before implementing.

## Evidence and intended change

In apps/admin/src/app/blog/page.tsx, the title_es column uses JavaScript truthiness for title_es in two places. A tab or a space passes that test. At line 227 the tooltip can begin with a separator. At line 233 the label can be invisible. The shared DataTable renders this cell again as primaryCol.cell(row) for mobile. The table's title attribute uses truncate.text separately. A single display function inside the column memo should supply both values.

1. Select trimmed Spanish when nonempty, then trimmed English, then the existing localized blog.no_title. A null or missing translation is empty. Keep interior spacing, accents and punctuation. Do not mutate the row. Preserve its original slug as the second visible line.
2. Return the selected title in the cell and combine it with the unchanged slug for the tooltip. Join nonempty parts with the existing separator. Ensure the memo follows the current translator. Leave title_es as the sort key. No shared DataTable, catalog or data-model change.
3. The route imports PushBatchError. Keep notification and confirmation content, composer defaults, article edits, sorting, publication, filters, roles and permissions untouched. Do not reuse a display placeholder in a write or notification. No API or database changes, calls to real services, or contact with readers.

## Acceptance

| Spanish | English | Expected label |
| --- | --- | --- |
| Guía local | Local guide | Guía local |
| spaces and tab | English article | English article |
| spaces | tab and spaces | localized missing title |
| empty | Shuttle times | Shuttle times |
| padded Spanish with interior spaces | Local guide | trimmed Spanish with interior spaces preserved |

Use synthetic drafts, unique identifiers and slugs in apps/admin/src/screens/__tests__/contentEditors.screen.test.tsx. Locate each title by its own slug in both responsive representations. Assert the corresponding desktop title attribute independently. Verify zero writes. Preserve existing editor tests.

## Verification

From apps/admin, using existing workspace dependencies, run the following before and after the approved implementation.

```sh
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 contentEditors
../../node_modules/.bin/tsc --noEmit --incremental false
../../node_modules/.bin/eslint --config ../../tools/lint-rules.config.mjs src/app/blog/page.tsx src/screens/__tests__/contentEditors.screen.test.tsx
```

At 1280 and 360 CSS px repeat with a marketing test session, light and dark, and Spanish, English and Portuguese labels. Check the tooltip at desktop size, the slug in both views and translated missing text. No form submission or publication. Confirm the list read is the only blog request. Rerun the area classifier on the final branch, obtain independent code review and verify CI. The previous cloud reproduction on Jira and the local red test do not constitute approval.
