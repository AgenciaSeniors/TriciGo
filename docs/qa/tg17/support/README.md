# TG-17 · Public support questions at larger text sizes

At 320px the last Spanish answer ran off the screen. At 360px the
whole page fit but the minus sign and a long word escaped their card.
The page now caps the side padding at 5% of the viewport width and
allows long words to break inside the disclosures. At 360px those
words fit on one line each. At 320px some words still need a break.

## Chromium checks

Render /support with a signed-out fake Supabase client and empty
responses. Switch languages with changeWebLanguage, wait for the
sign-in link and capture the main element. Serve it on loopback with
globals.css, the local Montserrat Latin font and the theme bootstrap.
The HTML matches across versions after removing inline styles for
each language. The contacts, ticket component, sign-in destination
and translated text are unchanged.

For each of Spanish, English and Portuguese, use 320, 360, 390, 768
and 1366 CSS pixels at 16, 24 and 32px root sizes. These sizes test
text enlargement independently of browser zoom. Try both system
themes and a saved preference overriding each opposite theme.
Open all seven disclosures, wait for fonts and compare scrollWidth
to clientWidth for each element. Count each view at most once per row.

| Views with overflow out of 180 | Before | After |
| --- | ---: | ---: |
| Document | 8 | 0 |
| Disclosure card | 24 | 0 |
| Summary or answer | 36 | 0 |

The minimum text contrast against the nearest opaque background
was 5.74 in light mode and 6.52 in dark mode on both versions.
At 360px with a 32px root, Tab visited the five links in order
with visible focus and Enter closed the first question. Lighthouse
12.8.2 accessibility scored 100 on the isolated Spanish content
in both themes with both mobile and desktop presets. Site navigation
and the footer are outside this measurement.

## Captures

The last question has keyboard focus and is open. All 16 Spanish
pairs matched byte for byte between system and saved preferences.
The desktop captures also matched across versions.

| Language | Width | Root | Theme | Before | After |
| --- | --- | --- | --- | --- | --- |
| es | 320px | 32px | Light | [Before](es-before-320-32-light.png) | [After](es-after-320-32-light.png) |
| es | 320px | 32px | Dark | [Before](es-before-320-32-dark.png) | [After](es-after-320-32-dark.png) |
| es | 360px | 32px | Light | [Before](es-before-360-32-light.png) | [After](es-after-360-32-light.png) |
| es | 360px | 32px | Dark | [Before](es-before-360-32-dark.png) | [After](es-after-360-32-dark.png) |
| es | 360px | 16px | Light | [Before](es-before-360-16-light.png) | [After](es-after-360-16-light.png) |
| es | 360px | 16px | Dark | [Before](es-before-360-16-dark.png) | [After](es-after-360-16-dark.png) |
| es | 1366px | 16px | Light | [Before](desktop-light.png) | [After](desktop-light.png) |
| es | 1366px | 16px | Dark | [Before](desktop-dark.png) | [After](desktop-dark.png) |
| en | 320px | 32px | Light | [Before](en-before-320-32-light.png) | [After](en-after-320-32-light.png) |
