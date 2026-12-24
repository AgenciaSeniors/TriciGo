# Transport directory

The public directory is a set of Spanish-language web pages. No
booking permissions or service activation switches change here.

- On a province page, the list marked `data-municipios` links a
  municipality only if its value matches a city page in that province.
  Other names are plain text. The province has its own booking link
  even when no municipality links to a city. City URLs use both slugs.
  Unknown locations go to the missing-page flow.
- Both province and city pages link to `/transporte#donde-funciona`
  through `CoverageNote`. Check the coverage explanation there. The
  presence or absence of a city page says nothing about nearby drivers.
- /transporte/aeropuerto-la-habana links to the routes in
  `apps/web/src/lib/airport-routes.ts`. The route page is specific to
  the destination. A destination missing from this editorial list is
  not evidence about driver availability.
- The province, city, airport and destination booking links all point
  to /book. They carry no route parameters. The rider still needs to
  check the pickup and destination and [choose a vehicle](service-options.md).
  The airport transfer text is informational. No ride is created from
  a visit to a directory page.

Check canonical links in the hub and province lists. Also check the other
spellings of each address, such as `/transporte/la_habana`, which
`transporteRedirects.ts` sends to the canonical one. A working redirect
alone does not exercise the booking form.
