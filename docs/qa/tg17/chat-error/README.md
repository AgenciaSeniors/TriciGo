# TG-17 · Web chat error boundary

The boundary received the same synthetic exception with a long unbroken
message in all cases. The screen harness rendered the actual component and
each locale. Chromium displayed the resulting markup in the compiled site's
font and CSS. The captures show only the boundary, without a signed-in ride,
header or footer. The reference is `0f2371b2`.

| Viewport | Theme | Before | After |
| --- | --- | --- | --- |
| 360 px | light | [Before](360-light-before.png) | [After](360-light-after.png) |
| 360 px | dark | [Before](360-dark-before.png) | [After](360-dark-after.png) |
| 1366 px | light | [Before](1366-light-before.png) | [After](1366-light-after.png) |
| 1366 px | dark | [Before](1366-dark-before.png) | [After](1366-dark-after.png) |

The Spanish samples above also represent the saved-theme runs. All saved
overrides on the opposite system theme matched their system equivalents
byte for byte. Chromium checked 24 combinations per revision, including
English and Portuguese. At 360 px the old content width was 622 px. The
new boundary fits both viewport widths. One theme-appropriate logo was
visible in every updated case. The retry button grew from 32 to 50 px high
and received keyboard focus. Minimum text contrast against the background
was 5.74 to 1 for the message, 6.31 to 1 for the button and 17.4 to 1
for the heading.

These captures exercise presentation. The separate screen tests invoke
the reset callback. Neither check establishes that a real interrupted chat
can reconnect or that an unsent message survives a route failure.

Lighthouse 12.8.2 scored 100 for accessibility in mobile and desktop mode
on the isolated Spanish markup in a local HTML shell with the compiled
styles. External HTTPS was blocked. The authenticated route was not audited.
