# TG-17 · Account pages, Help and Support

Each sheet shows a page before (`7eba0610`) and after, in the light and dark
theme, with the same made-up account. `-360` is a phone, `-1366` a laptop at
60 % scale (45 % in `soporte-sin-sesion`, `contacto` and `empresas`).

| Sheet | Page or state |
| --- | --- |
| `ayuda` | Profile → Help |
| `ayuda-respuesta` | Help with "¿Qué hago si olvidé algo en el vehículo?" open |
| `ayuda-sin-resultados` | Help after a search that finds nothing |
| `ayuda-sin-sesion` | Help without a session (it asked for the login) |
| `soporte-sin-sesion` | /support without a session |
| `contacto` | /contact |
| `acerca-de` | Profile → Acerca de |
| `empresas` | /empresas |
| `cuenta-cargando` | Any account page while the session is read |
| `cuenta-sin-conexion` | Any account page when the session cannot be renewed |

## Measured in Chromium

Production build (`next build`, standalone server) with every request to
Supabase answered locally. Each page in Spanish, English and Portuguese, at
320, 360, 768 and 1440 px, with the root text at 16, 20.8 and 32 px, and
Spanish in both themes: 432 views.

| Check | Result |
| --- | --- |
| Something wider than the screen or cut | 0 views |
| Text under 4.5:1 (3:1 when large) on what is behind it | 0 texts |
| Something to press under 44 × 44 px | "Iniciar sesión" of the tickets card on /support, 37 px tall. It is drawn by `SupportTickets`, in the next PR |
| Tab order, with a visible focus not covered by the header | Follows the page in the nine cases |

With an expired session and no answer from the server, the page said so after
12.4 s, or 1.3 s when the browser knew it was offline. When the server came
back it opened by itself in under a second.
