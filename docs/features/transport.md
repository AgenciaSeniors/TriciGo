# Transport directory

The public directory is a set of Spanish-language web pages. No
booking permissions or service activation switches change here.

- /transporte lists provinces from the coverage data. Each province
  can link to selected cities. The city pages use the province and city
  slugs together. Unknown locations go to the missing-page flow.
- /transporte/aeropuerto-la-habana links to the routes in
  `apps/web/src/lib/airport-routes.ts`. The route page is specific to
  the destination. A destination missing from this editorial list is
  not evidence about driver availability.
- The province, city, airport and destination booking links all point
  to /book. They carry no route parameters. The rider still needs to
  check the pickup and destination and [choose a vehicle](service-options.md).
  The airport transfer text is informational. No ride is created from
  a visit to a directory page.

Check canonical links in the hub and province lists as well as the
older URLs handled by `transporteRedirects.ts`. A working redirect
alone does not exercise the booking form.
