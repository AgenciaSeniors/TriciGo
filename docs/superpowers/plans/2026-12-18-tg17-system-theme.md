# TG-17 — Dark system preference without the head script

The head script already resolves the system choice before hydration (TG-125).
With scripting off the browser uses the CSS fallback instead. The root fallback
sets the palette but omits shadows and primary tints. Several surfaces still
select dark colors only when the script has set the theme attribute.

1. Compare the public home page in a local production build at 360 and 1366 px
   with light and dark system settings, an opposite saved preference, and
   scripting disabled. Keep the existing scripted appearance as the reference.
2. Exercise the actual global stylesheet with the existing cascade test helper.
   Check the public store buttons and corporate tile, ride badges, booking
   controls, wallet row and map popup, plus the dark root palette. Explicit
   light mode on a dark system must still take precedence.
3. Restore fallback parity in globals.css. Keep the header script, CSP, track
   stylesheet and application services unchanged. Test before and after, then
   rerun the web suite, type check, lint, translation check and production build.
4. Capture the home page again, measure the compiled colors and repeat the
   local browser smoke with synthetic API responses. Distinguish isolated style
   checks from signed-in navigation and device checks.
