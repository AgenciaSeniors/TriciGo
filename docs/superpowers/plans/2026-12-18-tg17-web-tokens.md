# TG-17 · Web colors and the last-resort font

The current stylesheet has no definitions for seven variables in use. Booking
cards and the tracking cancel button can lose their backgrounds, the address
divider can disappear, and keyboard selection in the address list uses a
different orange. The global boundary replaces the layout and asks for a font
that is not bundled under that name.

- Define compatibility variables in globals.css. Alias the existing backgrounds
  and divider. Match the accent channels to each theme, including the no-script
  fallback. Check the support label against its tinted message surface.
- Share the existing local font declarations between layout and global error.
  The boundary must still render without providers or the layout stylesheet.
- Test the missing tokens and boundary before changing them. Run the web suite,
  types, lint, i18n and a production build. Inspect actual computed colors in
  Chromium at phone and desktop sizes with system and saved themes.
- Keep the Tailwind migration independent. No service calls, permissions,
  routes, translations or mobile dependencies change here.

## Browser evidence

The [360 px comparison](../../qa/tg17/tg17-proof-360.png) and the
[1366 px comparison](../../qa/tg17/tg17-proof-1366.png) show CSS samples
from the two stylesheets in Chromium, including the existing fallback values.
These are isolated surfaces, without account data. The page layout and the
booking flow still need their own signed-in device checks.

On the standalone build, test both widths with light and dark system settings,
the opposite saved preference, then scripts disabled. A div with
`background:var(--card-bg)` resolves to white or #1a1a2e. A border using
`1px solid var(--border-subtle)` measures 1 px. The highlight channels match
the corresponding primary orange. Check the support label over its blue tint
in each mode. Run the web suite to repeat the color and font assertions.

## Store downloads on public pages

Keep the current light/dark appearance and both destination IDs. Put the
passenger and driver store URLs in a dependency-free module used by the
buttons, footer and structured data. Replace the four copies of the identical
landing CTA with a server-renderable pair. Distinguish passenger downloads by
their accessible names. Keep driver labels, referral capture, consent-gated
analytics and per-page styling intact. Promotional and referral routes need
separate money review and are outside this step.

Test all four landing templates with server rendering, verify the URLs, names,
new-tab protections and absence of copied URLs on the migrated surfaces.
Run the web suite, types, lint, i18n, build and browser checks again.
