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
This component does not grant access or fetch or cache records.

No real service, route, payment or repeat action is included. Wiring,
repeat with a new quote, cross-review and device checks are pending.

## Verification

Four screen tests failed before adding snapshot validation. The operator,
shop, mixed list and missing time zone cases then passed. All 11 screen
tests passed, 31 with the web theme, text and key checks. The three
address guard tests, web type check, scoped ESLint and locale parity
passed. In an isolated Chromium harness using synthetic shipments,
the document fit 48 combinations of width (320, 390, 768, 1280 px),
text size (100% and 200%), theme and language. A keyboard check cleared
the date filters and restored all three rows.

## Follow-up · Filtered CSV

1. Test a user-initiated CSV download over the complete, filtered snapshot.
   Assert row order, accents, formula handling, UTF-8 BOM and CRLF. Test
   that a stale, failed or empty result and loss of export availability
   leave no download action.
2. Build the file only on click. Use the existing csvCell encoder for
   every cell. Include just the visible reference, Cuban local timestamp,
   employee, cleaned branch label and translated status. Release the URL.
3. Recheck the suite, guards and a synthetic browser download. A real
   integration must verify active membership and export scope immediately
   before export. The owner must withhold or invalidate the exportable
   snapshot until the full authorized result is current. No public link
   or user interface property can establish these rights.

The two new download tests failed without the implementation. With CSV
added, all 13 screen tests passed, 33 including web guards. The address
guard and CSV utility suite passed all 10 tests. Type checks, scoped lint
and translation parity passed again. Chromium repeated the 48 layouts
and downloaded a filtered test CSV by keyboard. It contained one expected
shipment, quoted accented text and an escaped formula, with a BOM and
CRLF. This validates the generated file, not a live permission check or
an Excel installation. The button is absent unless the owner explicitly
marks the current snapshot exportable.

## Follow-up · Start a new parcel from one completed or cancelled shipment

1. Offer the action only for an explicitly repeatable, inactive row.
   Selection passes a reference to the parent to obtain a fresh, authorized
   parcel for that row. Keep recipient details out of the history and CSV.
2. Match the current read, operator, business, reference, pickup and repeat
   request before previewing the parcel. Test a late reply, a retired pickup,
   lost availability, leaving and returning, and a second press.
3. Review the branch, package and measurements and allow correcting the
   recipient and description. Drop old instructions, delivery notes, destination,
   proof code, price, tracking and order identifiers. Build a new parcel
   with an explicit field list matching the output of #2190.
4. Test the handoff to #2201 in an isolated copy. Its parent must start a
   new context, verify the pickup is current, collect a new destination,
   obtain a fresh quote and require explicit confirmation before issuing
   a new intent. Recovery of an interrupted intent is a separate action.
   This change cannot quote, confirm, charge or send an order.

The first ten repeat cases failed before the action existed. All eleven
passed after implementation, including an invalid historical weight case.
The web checks passed 44 tests and the address and CSV checks passed ten.
Scoped lint, locale parity and web type checking passed. A separate
integration copy with #2190 and #2201 passed type checking and 72 tests,
including a form → history → reviewed draft → destination handoff with
no prior notes and a required new address. A synthetic Chromium check
exercised the review in 48 layouts and the keyboard handoff. No live
membership, quote or device verification was performed.
