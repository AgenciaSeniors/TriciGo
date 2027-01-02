# TG-129 · Airport destination descriptions and fare comparisons

Reservation 12536. The four destination pages show approximate distances
and trip preparation advice. They do not publish a measured fare table.
Check the generated description, canonical URL, Open Graph and Twitter
for every destination. Reproduce unsupported promises in the snippets,
rendered paragraphs and FAQ answers and structured data before editing the copy.

Keep the existing route identities and the hub unchanged. Describe how
to check the actual estimate for the chosen destination. Do not compare
prices without a measured fare for each trip, invent amounts, change
booking behavior or assert live driver availability. Run the route,
metadata, localization and related landing suites with synthetic data.

## Results for TG-299

All four static service records advertised inventory without reading a
driver state. Three search descriptions advertised indicative prices,
and the paragraphs or FAQs made comparisons without a pair of priced
routes. The hub in TG-291 is a different page.

On 1f02fec4 the expanded airport suite failed 11 of 29 cases. The
correction removes the availability property, keeps the CUP currency
and points to the in-app estimate. It retains the rough distances,
destination labels, service identity, pickup conditions and both links.
The public quote and measured road fares remain separate TG-129 work.

From apps/web, run the following commands with the workspace installed.

```sh
../../node_modules/.bin/vitest run --maxWorkers=2 airportReflow publicCopy cubaPages untranslatedText shareMetadata sitemap pageMetadata notFoundStatus transporteRedirects coverageClaims
../../node_modules/.bin/tsc --noEmit --incremental false
../../node_modules/.bin/eslint . --config ../../tools/lint-rules.config.mjs
```

All 259 checks passed. Types and translation parity passed. Lint found
19 warnings outside the edited files and no errors. In offline Chromium,
render each destination with an empty blog response and the web styles
at 320, 360 and 1366 CSS pixels, with 16 and 32 pixel root text in both
themes. All 48 renders kept both booking links and had no horizontal
overflow. No live fare, pickup or physical device was tested.
