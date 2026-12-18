# TG-17 · Read the fallback document with enlarged text

At a 32px root the English title loses letters at both edges of a
360px viewport and the document reaches 368px. All three retry labels
need more than the space between the page gutters at 320px.

1. Reproduce the issue without providers or global CSS. Mount the
   document with the local web font and stub error reporting.
2. Add a regression test for the independent document. Bound the
   heading size and horizontal padding locally, keeping the copy,
   theme, language, error reporting and retry behavior intact.
3. Compare both versions in Chromium at 320, 360, 390, 768 and 1366px
   with three root sizes, three languages and four theme settings.
   Verify keyboard retry, contrast and the minimum button height.
   Run the focused web checks and save local captures and the patch.
