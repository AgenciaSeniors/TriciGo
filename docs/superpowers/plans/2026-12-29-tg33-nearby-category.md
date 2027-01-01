# TG-33 · Nearby category results in Matanzas

The pilot report describes a hotel about 600 m away listed after hotels
36 and 44 km away. The search RPC has its own ranking and limit. The app
requests a 30 km radius and the shared ranker already separates rows beyond
25 km. Reproduce the reported distances as a control and check the separate
case of a nearer hotel losing on name or source inside the same band.

## Scope

1. Add failing tests in the address search utility. Use synthetic coordinates
   and the same category metadata as the filtered search results. Include a
   nearby venue without the literal category in its name and more distant
   matches preferred by name, provider or history.
2. In rankSearchResults only, use distance first when the query is just a
   known category, all candidates match it and the origin is in Cuba.
   Unknown coordinates must not become a zero-distance hit. Preserve score
   and original order as tie breakers. Leave mixed lists, named searches
   and nationwide searches on the existing path.
3. Run the utility suite, web and rider category screens and the admin
   address search checks. Verify the same fixture on the merged web list.
   Check types and lint, then verify against the latest master.

The ranking is applied before the display cap. It cannot restore a place
omitted by a provider or alter a raw database result. This change does not
modify the API, database, caches, history, category filters, deduplication,
selection, geocoding, pricing, matching, permissions or search radius.
No release or map service is required for the synthetic checks.

## Verification

From packages/utils run `pnpm exec vitest run addressSearch tg105SearchPart2`
and `pnpm exec tsc --noEmit`. From apps/web run
`pnpm exec vitest run webCategorySearch addressResults`. From apps/client
run `pnpm exec vitest run webCategorySearch searchCategoryRepeats addressSearch`.
Keep device and on-site verification separate from simulated responses.
