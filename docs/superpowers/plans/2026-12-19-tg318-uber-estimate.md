# TG-318 — Fare language on /uber-cuba

The comparison page promises the rider knows the final price before confirming.
The public service pages instead explain that the quote is an estimate and that
waiting beyond the free period can cost more. The comparison copy is static and
feeds the search description and both social previews as well as the page.

1. Render the existing server component without published posts. Assert that
   the previews and each price reference describe an estimate in CUP. Reject
   the old guarantee and check that the guide explains time and waiting.
2. Edit only the comparison copy. Keep coverage, navigation, payments, other
   services and the data sources unchanged. Use no fixed rates or durations.
3. Run the page, metadata, public copy, coverage and language regressions,
   TypeScript and lint. Check the article and its links with enlarged text.
   A phone check of the integrated route remains separate.

## Evidence

On d9899c48 the two new assertions failed while both layout tests passed.
After editing the copy, all 207 tests across six web suites passed, as did
TypeScript, ESLint and locale parity. In offline Chromium, render the actual
server markup with no blog links, globals.css and Montserrat, then inspect
paragraphs and links at 320, 360 and 768 CSS pixels, light and dark, at
16 and 32 px root text. None of the twelve views overflowed horizontally.
