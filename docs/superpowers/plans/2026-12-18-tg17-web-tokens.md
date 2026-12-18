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
