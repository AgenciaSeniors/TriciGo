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

## Keyboard follow-up with TG-36

A price search leaves one question in a rounded, clipped list. In Chrome the
global outer focus ring was entirely clipped on the closed button. Its text
also used the browser's button face instead of the surrounding typeface.
Keep the list clipping and semantics. Move the 2 px outline inside the
button, inherit the page font, and check both styles after filtering.
Compare real Tab focus with the blurred state at 320, 390 and 1366 px, in
both themes, including 200% text at 320 px. Recheck the localized answer
with the revised TG-36 catalog and with the other pending Help changes.

The screen test checks focus retention on open and close. Check the ring
in a browser because the screen test does not paint clipped content.

1. Open /profile/help. Type precio, price or preço in the matching locale.
2. Press Tab once. In Chrome, compare the closed button with a blurred
   capture. The ring used to be absent on all four sides. Press Enter
   and compare again. The question should retain focus after opening.
3. Check the computed font on the question and answer. Both should use
   the bundled Montserrat. Test 320 px at 200% text, 390 and 1366 px
   at 100%, light and dark. Check the rounded corners as well as the edges.

Chrome 159 showed the ring in all 36 Help pairs and the correct typeface
in all three locales. The 36 Support pairs retained visible focus.
The redesign in #2007 uses Button with the row variant and its shared
styles. Keep that component and its focus rules when combining the PRs.
Its 36 Help pairs also showed an inset outline on all four sides.
