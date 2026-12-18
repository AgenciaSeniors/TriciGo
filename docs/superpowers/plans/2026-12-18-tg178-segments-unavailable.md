# TG-178 — distinguish an unavailable Segments RPC

The service maps a missing RPC (PGRST202) to the typed SEGMENTS_UNAVAILABLE
error with HTTP status 503. The shared formatter maps every 5xx status to
a generic server error. Keep its behavior for other callers and failures.
Only this page should recognize the typed code and use the localized
message promised for migration 00707.

1. Render the page with a synthetic missing counts RPC, then exercise the
   equivalent list failure. Check that users see the correct explanation.
   Leave the role, city and export coverage in #1556 untouched.
2. Route the existing displayed errors through the same page-local formatter
   and translate the unavailable message in the three admin dictionaries.
   Do not alter the RPCs, filters, data handling, exports or permissions.
3. Verify that other failures retain the existing fallback and that the
   typed message appears only for missing functions. Run the new screen
   suite, service cases, admin tests, types, lint and translation checks.
   Use synthetic HTTP only. No campaigns, live recipients or downloads.

Risk: matching only a 503 status would mislabel unrelated outages. Avoid a
global formatter change or leaking raw backend diagnostics in the new text.

## Results

On 97b084b7 with the new dictionaries and the original page, three of four
screen tests failed. The count alert, list error and failed download notice
all lost the reason. The unrelated 503 control passed. Restoring the page
change made all four pass, including a list retry that returned no rows.
The last case used a synthetic row and a stubbed file writer. No file was
written. The tests mounted the screen without an authenticated browser or
live backend. They do not imply a missing migration in production.
