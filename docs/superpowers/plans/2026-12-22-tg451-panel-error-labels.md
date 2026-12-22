# TG-451 · Translate the panel error banner controls

[Panel QA, items 4 and 13](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=14385)

With a simulated operator on the Spanish driver list, fail the list read and press Tab from Retry to the close button. On `757db753` the accessible name switches to English. Retry also has a fixed Spanish default, even when the component is tested against another catalog.

## Plan

1. Verify both button names with the Spanish, English and Portuguese admin resources. Keep the custom retry label test and exercise dismissal and successful retry on the directory.
2. Localize the close button and reuse the existing retry key. Leave layout, consumers, data, callbacks, roles and permissions unchanged.
3. Compare the alert's accessibility tree in offline Chromium before and after. Run the banner and directory suites, panel type checking, lint and locale parity.

The live panel initializes only the Spanish admin catalog. English and Portuguese checks cover catalog behavior in isolation.

## Verification

The banner and driver directory suites failed in five cases before the fix. All 27 cases passed afterward. They cover the three catalogs, a custom retry label, no controls, dismissal, and recovery after the driver list request fails. Run from `apps/admin` with `vitest run adminErrorBannerLayout driverDirectory`.

The images below show the isolated alert markup from the directory test with panel styles and the corresponding Playwright accessibility snapshot in Chromium 156 at 390 CSS pixels. Tab reached the retry button and then the close button. The latter changed from "Dismiss error" to "Cerrar aviso de error". No authenticated session, physical device or screen reader audio was tested.

| Before | After |
| --- | --- |
| ![English name for the focused close button](tg451/before.png) | ![Spanish name for the focused close button](tg451/after.png) |
