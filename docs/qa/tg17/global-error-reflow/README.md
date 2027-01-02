# TG-17 · Reading the global error document at 200% text

With a 32px root, the English heading lost letters at both edges.
The document measured 348px on a 320px viewport and 368px on a
360px viewport. Both now fit. The retry button keeps its 48px
minimum height.

## Local reproduction

Mount GlobalError with React in a fresh document on loopback, using
the local Montserrat Latin font and no global CSS, layout or providers.
Build this test entry with Vite. Pass a synthetic error and replace
Sentry and the reset callback with counters. Wait for the selected
language, resolved theme and font before measuring.

Use Spanish, English and Portuguese at 320, 360, 390, 768 and 1366 CSS
pixels. Set the root size to 16, 24 and 32px independently of zoom.
Use system light, system dark and a saved override on each opposite
system theme. Compare document width to viewport width and element
widths to the space between the main element's left and right padding.

| Chromium views affected out of 180 | Before | After |
| --- | ---: | ---: |
| Document overflow | 8 | 0 |
| Heading exceeds content width | 24 | 0 |
| Retry button exceeds content width | 28 | 0 |
| Message exceeds content width | 0 | 0 |

At 320px and a 32px root, Tab reached the button and Enter invoked
reset once per language and theme combination. Each document reported
one synthetic error to the stub. Its details stayed out of the page.
Minimum text contrast was 17.40 for the heading, 5.74 for the message
and 6.31 for the button. Lighthouse 12.8.2 accessibility scored 100 on
the isolated English document in light and dark modes with mobile and
desktop settings. These checks exclude actual Next.js recovery and
Sentry delivery.

## Captures

Each system capture matched the corresponding saved theme. Desktop
controls matched across versions. Identical images are stored once.

| Language | Width | Root | Theme | Before | After |
| --- | --- | --- | --- | --- | --- |
| en | 360px | 16px | Light | [Before](before-en-360-16-light.png) | [After](after-en-360-16-light.png) |
| en | 360px | 16px | Dark | [Before](before-en-360-16-dark.png) | [After](after-en-360-16-dark.png) |
| en | 360px | 32px | Light | [Before](before-en-360-32-light.png) | [After](after-en-360-32-light.png) |
| en | 360px | 32px | Dark | [Before](before-en-360-32-dark.png) | [After](after-en-360-32-dark.png) |
| pt | 320px | 32px | Light | [Before](before-pt-320-32-light.png) | [After](after-pt-320-32-light.png) |
| pt | 320px | 32px | Dark | [Before](before-pt-320-32-dark.png) | [After](after-pt-320-32-dark.png) |
| es | 360px | 32px | Light | [Before](before-es-360-32-light.png) | [After](after-es-360-32-light.png) |
| es | 360px | 32px | Dark | [Before](before-es-360-32-dark.png) | [After](after-es-360-32-dark.png) |
| en | 1366px | 16px | Light | [Before](en-1366-16-light.png) | [After](en-1366-16-light.png) |
| en | 1366px | 16px | Dark | [Before](en-1366-16-dark.png) | [After](en-1366-16-dark.png) |
| en | 1366px | 32px | Light | [Before](en-1366-32-light.png) | [After](en-1366-32-light.png) |
| en | 1366px | 32px | Dark | [Before](en-1366-32-dark.png) | [After](en-1366-32-dark.png) |
