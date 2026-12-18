# TG-17 · Check shared empty states at large text sizes

1. Render WebEmptyState with current notification, receipt and
   recurring ride translations in their respective content widths.
   Measure title, description, link and button overflow in Chromium.
   Use synthetic actions and keep pages, services and data out of scope.
2. Capture the failing cases and add regression tests before changing
   styles. Keep the current text, theme colors and action behavior.
3. Repeat at 320 to 1366 px in all three locales and both themes.
   Verify the action-free state, button callback and link destination.
   Save before and after images and run local checks.
