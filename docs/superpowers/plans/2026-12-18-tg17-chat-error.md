# TG-17 — Web chat error boundary

The route fallback renders an unbounded exception message and a handwritten
brand. A long message can make the page wider than the screen. Error details
are implementation-specific and need not be in the rider's language.

1. Render the existing boundary in Spanish, English and Portuguese. Confirm
   the old markup exposes an injected diagnostic. Capture it at 360 and
   1366 px with the current stylesheet, using both system and saved themes.
2. Use the shared Wordmark, translated error and retry labels, and existing
   primary button styles. Provide a main heading and an announced error.
   Keep Next's reset action. Leave the chat page and its services untouched.
3. Verify no diagnostic text or digest appears, the translated button calls
   reset exactly once, and the right logo is visible in each theme. Measure
   overflow and contrast in Chromium with the rendered component.
4. Check the web suite, type checking, lint, translation parity, build and
   browser smoke. Document the limits of an isolated boundary test.
