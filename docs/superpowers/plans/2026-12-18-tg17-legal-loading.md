# TG-17 · Identify the legal document while the browser retries the CMS

When the server has no document, both /terms and /privacy initially
show the same paragraph. It gives readers no document heading or
programmatic loading status. This happens before the shared legal
document components render.

1. Hold the browser read pending in both routes. Test the server HTML
   and the browser state for a translated document heading and status.
   Verify the status disappears when the real page renders.
2. Share the waiting view between these two routes only. Use existing
   translations, theme colors and the web skeleton. Keep the CMS
   read, built-in documents, sanitizer and rendered article unchanged.
3. Check both routes with enlarged text, three languages and both
   system and saved themes. Inspect the accessibility tree directly,
   record the viewport and contrast checks and run focused tests.
   Leave the full build and smoke checks to CI.
