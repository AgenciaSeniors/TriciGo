# TG-17 · Reflow on /uber-cuba

1. Render the page with and without the optional published guide and
   measure the body in offline Chromium with the web CSS and local font.
2. Identify any oversized text and links at 320, 360 and 1366 CSS pixels,
   in both themes and with a 16, 24 or 32 pixel root font.
3. Add regression coverage before changing the layout. Preserve editorial
   copy, metadata, structured data, destinations and shared components.
4. Rerun focused checks, types, lint and browser measurements. Record
   before and after screenshots, counts and manual verification limits.

## Results

Both new checks failed on `fa0d993e`. Reusing the responsive title and
padding rules of the service pages removed horizontal overflow without
changing the shared store buttons. The combined page, metadata, sitemap
and reflow suites passed 128 tests. Web types passed and lint reported
19 warnings in unchanged files and no errors.

[Measurements and screenshots](../../qa/tg17/uber-cuba/README.md)
