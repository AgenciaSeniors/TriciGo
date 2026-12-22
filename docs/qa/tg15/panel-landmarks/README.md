# TG-15 · Header and bottom navigation names

The Spanish panel exposed two English landmark names to assistive technology.
The header and mobile navigation now read their labels from the admin catalog.

## Check

Run `vitest run panelHeader` in `apps/admin`. The test mounts the real header
and bottom navigation with a synthetic role and session. The four Spanish
cases check both names and the current link on the operations dashboard or
marketing launch page. English and Portuguese cover the other catalogs in
isolation. The panel ships only the Spanish admin catalog.

Five cases failed on `757db753`. The English control already passed.
The combined run of panelHeader, panelLabels, panelHome and settingsCleanup
passed all 95 cases with the fix.

## Browser evidence

These captures show the banner and navigation rows from the Playwright
accessibility snapshot in Chromium 156. The input was the isolated Spanish
operator markup for `/` from the screen test with network access blocked.
The visible text was identical. These are accessibility tree excerpts.
No live account, physical device or screen reader audio was used.

| Before | After |
| --- | --- |
| ![Two English names](before.png) | ![Both names in Spanish](after.png) |
