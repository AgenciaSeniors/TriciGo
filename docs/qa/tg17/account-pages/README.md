# TG-17 · The signed-in account pages

Each sheet shows a page before (`master` at `7eba0610`) and after, in the light
and dark theme, with the same made-up account. `-360` is a phone, `-1366` a
laptop at 45 % scale. `estados-claro` and `estados-oscuro` put together what a
phone shows when the server does not answer, while it loads, and for a
suspended company.

The sheets were compared again after merging `master` on 2026-12-23: only the
header (from `master`) and `soporte` changed, so only `soporte` was repeated.

| Sheet | Page |
| --- | --- |
| `perfil` `configuracion` `editar` `dispositivos` `bloqueados` | /profile, settings, edit, devices, blocked-users |
| `foto` | The crop of the photo, in /profile/edit |
| `seguridad` `contactos` | /profile/safety, trusted-contacts |
| `lugares` `lugares-nuevo` `preferencias` `recurrentes` | saved-locations (and its form), ride-preferences, recurring-rides |
| `elegir-mapa` | "Elegir en el mapa" of a saved place: what the button did, and now to the map, to the point and back to the form |
| `referidos` | /profile/referral |
| `empresa` `empresa-solicitud` | /profile/corporate and /empresas/registro |
| `soporte` `ticket` | /support with a session, and one ticket |
| `notificaciones` | /notifications |
| `avisos` | What five pages say when something changes on the way: another account signs in, the profile is edited while it is saved, a company opens its payment, whose a payment is cannot be read, the referral cannot be checked, the inbox cannot be read again after "Marcar todas" |

## Measured in Chromium

Production build (`next build`, standalone server) with every request to
Supabase answered locally. 44 pages and states, each in Spanish, English and
Portuguese, at 320, 360, 768 and 1440 px, with the root text at 16, 20.8 and
32 px, and Spanish in both themes: 2112 views.

| Check | Result |
| --- | --- |
| Something wider than the screen or cut | 0 |
| A word broken in two lines (text at 100 and 130 %) | Only the referral link, which has no spaces |
| Text under 4.5:1 (3:1 when large) on what is behind it | 0 |
| Something to press under 44 × 44 px | Only the "Mapbox" logo, 88 × 23, which Mapbox draws |
| Tab order, with a visible focus not covered by the header | Follows the page. The hour and the minutes inside a time field show the browser's own mark |

The states of `avisos`, a balance that could not be read again and a "Ver más"
that failed were measured the same way: 576 more views, only the referral link
and the word "Unread" that only a screen reader reads.

`avisos` and `elegir-mapa` were taken after the site changed to Inter (#2073):
the others show the same pages in Montserrat.
