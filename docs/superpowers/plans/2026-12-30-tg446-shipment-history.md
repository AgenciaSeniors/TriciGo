# TG-446 · Business shipment history

This is the presentation part of [S12](2026-12-21-tg5-business-deliveries.md).
Test it independently with synthetic records. The pilot stays off.

1. Test the combined date, employee, branch and lifecycle filters against
   shipment requests, including searches without an invoice. Use inclusive
   Cuban calendar dates, including the 2026 summer time extension.
2. Check the empty list, no matches, inverted dates and clearing filters.
   Test late results on a change of business or operator and on return.
   Hide every row and filter choice while loading or after a failed read.
3. Build the panel with the account controls and ES, EN and PT strings.
   Show a short reference, creation time, safe branch label, employee
   and lifecycle. Check the actual behavior in web screen tests, run the
   address and text guards, lint, type checking and locale parity.
4. Exercise narrow and wide screens, both themes and enlarged text.

## Integration

S9 must provide a complete, already authorized snapshot. Never filter one
page as if it were the full history. The reader owns current membership
checks, scope, pagination, status mapping and disambiguated display labels.
Give each read a fresh context ID, even on a switch back to the same shop,
and retain the original ID on delayed replies. Replace the snapshot on a
refresh. Revoke the old view immediately on a change of identity or access.
This component does not grant access or fetch, cache or export records.

No real service, route, payment or repeat action is included. Wiring,
repeat with a new quote, CSV, cross-review and device checks are pending.

## Verification

Four screen tests failed before adding snapshot validation. The operator,
shop, mixed list and missing time zone cases then passed. All 11 screen
tests passed, 31 with the web theme, text and key checks. The three
address guard tests, web type check, scoped ESLint and locale parity
passed. In an isolated Chromium harness using synthetic shipments,
the document fit 48 combinations of width (320, 390, 768, 1280 px),
text size (100% and 200%), theme and language. A keyboard check cleared
the date filters and restored all three rows.
