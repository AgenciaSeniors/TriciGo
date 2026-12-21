# TG-18 · Price and promotion answers in rider web Help

## Scope

Use the existing price question and answer and promotion question from the
common catalog. Explain the manual action with the current booking button
label from the rider catalog. Only an eligible sign-up code may validate
automatically. Do not edit booking, pricing, promotion eligibility or mobile
copy. The booking screen disables Apply until an estimate is available.

## Verification

1. Start a local signed-in Help screen. Reproduce the missing questions with
   price and promotion searches in ES, EN and PT, including unaccented input.
2. Add both rows before filtering. Use a web-only answer in all three locales.
   Verify the visible answer through the button's controlled region, then
   clear the search, change languages and check the empty result.
3. Check #1932 and #2007 together with the other Help answers (#1937 and
   #1953). Preserve question identity when switching languages and keep both
   test suites. Do not replace the accordion or change the theme.
4. Run the focused Help screen tests, web theme and translation guards,
   typecheck, lint and catalog parity. Run the full web suite in the combined
   temporary checkout. Keep blocking findings separate from release evidence.
