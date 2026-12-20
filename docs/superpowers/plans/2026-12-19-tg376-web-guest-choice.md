# TG-376 | Show who is riding on the web

Both passenger choices carry the same btn-base and an undefined
btn-secondary class. The semantic pressed state does not affect
appearance. Outside the input fields there is no visible indication
of the selected passenger.

1. Render the real GuestRideForm with both values in each language.
   Verify an accessible pressed button and a visible non-color cue.
   Check that switching back removes the fields and that disabling
   the fieldset blocks interaction. Reproduce with the current CSS.
2. Use the existing solid and outlined button variants. Give only
   the selected choice a decorative check. Let the group wrap at
   small widths and when text grows. Keep keyboard focus visible.
3. Test the isolated form with real translations and Chromium at
   320, 360 and 1280 px, both themes and 16 and 32 px root text.
   Compare computed fills, contrast, cue and keyboard focus. Verify
   the neighboring booking tests, translations, types and lint.

The web component takes a contact and callback as props and imports
only translation support and a type. The parent booking page uses
access, money and dispatch services. Keep that route, callbacks,
contact handling, validation, SMS, eligibility and native UI unchanged.

## Results

The three locale regressions failed before the fix. On 0fd088a5,
neither option differed in fill and neither had a mark in any of the
72 synthetic cases. Both now have distinct treatment and only the
pressed option has a check. Minimum measured text contrast was 6.08
or higher. All cases fit and showed keyboard focus. Chromium loaded
Montserrat and the local CSS with hydrated markup from the screen
harness. No account or network requests were needed.

Run from apps/web with
`pnpm exec vitest run guestRideChoice bookRidePreferences bookRideRequested bookSummary bookDelivery.screen textContrast disabledButtonContrast untranslatedText`.
All 86 cases passed. On an integrated test build, check Tab and Space
in both directions with guest rides enabled. Check disabled controls
and the overall page at 200 percent zoom. Device checks remain open.

| Before at 360 px | After at 360 px |
| --- | --- |
| ![Light before](tg376-before-light.png) | ![Light after](tg376-after-light.png) |
| ![Dark before](tg376-before-dark.png) | ![Dark after](tg376-after-dark.png) |
