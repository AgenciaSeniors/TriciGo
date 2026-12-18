# TG-13 · Rider cross-street choices

Rider, item 3 of [TG-13](https://edua56621636.atlassian.net/browse/TG-13), reservation 12326. Baseline 435897fa, 18 December 2026.

## Question

Can a rider choose a crossing other than the first one returned while entering “Infanta e/ Reina y Zanja”? AddressSearchInput creates text completions with needsResolution and NaN coordinates at both stages. The selector currently compares search rows by distance and word overlap. The distance helper returns zero for missing geometry. Check whether a shared prefix is enough to lose an option.

## Plan

1. Feed independent street names to the mounted input through the fake HTTP handler. Test the first and second lists separately. A first tap should complete the field. Only a fully resolved selection should reach the caller, with the returned point and pin confirmation.
2. Exercise the local selector with repeated text, different suffixes, a list limit and resolved rows. Record failures on the baseline before changing it.
3. If reproduced, file an Error for TG-13. Compare unlocated choices by complete text and keep them separate from resolved places. Keep ranking, limits and geographic deduplication for resolved rows intact.
4. Rerun the new tests, selector and rider address regressions, client types, lint, translations and the PR gate. Document device checks separately.

## Boundaries

The runtime edit is limited to apps/client/src/lib/searchRowSelection.ts. Its only imports are tokenOverlapRatio and haversineDistance from packages/utils/src/geo.ts. The review classifier reported no sensitive area for the selector, helpers, new tests or notes. Keep the component, shared helpers, service calls, ride logic, maps and search history unchanged. Use synthetic fixtures and local HTTP interception only.

## Follow-up while testing · reservation 12345

The two screen tests and selector cases now pass for TG-278. A separate first-stage input, “Infanta e/ ” with a final space, rendered no results on the original build. Check this again with the selector fix in place. Inspect the pure parseCubanAddress function separately because a greedy whitespace match may leave a space in the crossing name.

1. Exercise both “entre” and “e/” with one or more trailing spaces after the separator and after “y”. Include a complete block with short street names.
2. Mount the search again with the trailing space and verify a suggested choice can be tapped. Record any remaining parser failure independently of TG-278.
3. If reproduced, trim trailing whitespace before matching in parseCubanAddress and rerun the utils suite and rider checks. This parser is shared with the web input. Keep internal spaces, numbers and letters intact. No service, request or lookup change is needed.

The review classifier reported no sensitive area for geo.ts, its direct imports or the additional parser test.
