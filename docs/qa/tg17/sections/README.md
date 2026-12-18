# TG-17 · Contact and business sections

The production builds run on localhost in Chromium. The reference is
`2b0c1982`. Each row links to the section clipped at its rendered size.
The contact crop shows the public support mailbox. The phone link was
checked separately in the DOM. Business crops show the inline registration
link. Each business crop was identical before and after.

| Viewport | Theme | Contact before | Contact after | Business, both builds |
| --- | --- | --- | --- | --- |
| 360 px | light | [Before](contact-360-light-before.png) | [After](contact-360-light-after.png) | [Both](business-360-light.png) |
| 360 px | dark | [Before](contact-360-dark-before.png) | [After](contact-360-dark-after.png) | [Both](business-360-dark.png) |
| 1366 px | light | [Before](contact-1366-light-before.png) | [After](contact-1366-light-after.png) | [Both](business-1366-light.png) |
| 1366 px | dark | [Before](contact-1366-dark-before.png) | [After](contact-1366-dark-after.png) | [Both](business-1366-dark.png) |

Each capture was repeated with a stored override opposing the system theme.
All override crops matched their system equivalents byte for byte. All 16
page, width, theme and preference combinations kept their section positions,
dimensions, heading sizes and spacing. No horizontal overflow or uncaught
page exception occurred. The API response for the local feature flag was
synthetic. No form was submitted.

The email and telephone links changed from no decoration to underlined.
The links in the business copy remained underlined. Measured link contrast
against the background was 6.14 to 1 in light mode and 6.88 to 1 in dark
mode. Contrast with adjacent text was only 1.07 to 1 in both modes, hence
the persistent visual cue. Mobile and desktop Lighthouse accessibility
scored 100 on both routes in the local build with external HTTPS blocked.
