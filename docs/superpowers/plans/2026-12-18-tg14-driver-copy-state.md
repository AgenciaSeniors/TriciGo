# TG-14 · Copy confirmation on the public driver page

Reservation CLOUD17-W2 (12562) is limited to the copy button's display
state on `/conductores`. The route and imports are outside review areas.
Leave URL validation, session storage, registration, incentives, styles
and text unchanged. Use only synthetic parameters and clipboard doubles.

1. Render the invitation with an invented code and copy it successfully.
   Try another copy within two seconds, once failing and once succeeding.
   Check whether the previous success or its timer affects the newer one.
2. Update the query while keeping the invitation mounted. Exercise both
   an immediate success and a pending write that finishes after the change.
   A code never copied must have no success label.
3. If reproduced, scope feedback to the current code and attempt. Preserve
   manual copying and the two-second confirmation. Check retries, timer
   cleanup, languages, touch and desktop interaction in isolated tests.
   Run the related web tests, lint, types, translation and PR checks.
