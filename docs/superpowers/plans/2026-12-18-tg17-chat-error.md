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

## Results

Three locale tests exposed the diagnostic and the brand test failed before
the change. Three existing retry behaviors served as passing controls. All
seven new cases then passed, including a single call to the boundary reset.
The [visual evidence](../../qa/tg17/chat-error/README.md) covers the
component in isolation. The live chat route still needs a device round.

All 1,341 web tests in 120 files passed. Type checking and locale checks
passed. Lint reported no errors and 19 existing warnings. Next built 105
pages. Chromium passed all nine local smoke routes using synthetic responses
for the browser, server and middleware. The synthetic article is local only.
