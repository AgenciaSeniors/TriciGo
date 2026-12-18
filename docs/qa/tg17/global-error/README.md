# TG-17 · Global error document

These screenshots request English. The old document was always Spanish
and light. The new one reads the saved preference without initializing
the application or downloading another language.

| Viewport | Theme | Before (f918bf51) | After |
| --- | --- | --- | --- |
| 360 px | Light | [Before](360-light-before.png) | [After](360-light-after.png) |
| 360 px | Dark | [Before](360-dark-before.png) | [After](360-dark-after.png) |
| 1366 px | Light | [Before](1366-light-before.png) | [After](1366-light-after.png) |
| 1366 px | Dark | [Before](1366-dark-before.png) | [After](1366-dark-after.png) |

Each version ran 24 times in Chromium. The four combinations above were
repeated with a saved override on the opposite system theme, in Spanish,
English and Portuguese. The saved and automatic captures matched byte for
byte for each requested theme. Each document reported the synthetic error
once to a stub, kept the exception out of the text and invoked reset once
after Tab and Enter. The retry button grew from 43 to 48 px. Minimum
contrast was 5.74 to 1 for the message, 6.31 to 1 for the action and
17.4 to 1 for the heading. No horizontal overflow was observed.

The harness mounted the real component into a fresh document using React
and Vite with the local Montserrat file mapped to a test class. It omitted
global styles and providers and replaced Sentry with a counter. Lighthouse
12.8.2 scored the new Spanish document 100 for accessibility with mobile
and desktop settings. This does not establish that Sentry received an event
or that a real Next.js failure can be recovered. A full build and separate
browser smoke covered ordinary routes with simulated data.
