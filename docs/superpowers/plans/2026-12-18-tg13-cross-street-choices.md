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

## Reproduction and results

For [TG-278](https://edua56621636.atlassian.net/browse/TG-278), run the client command at 01c82f4f. The fake endpoint returns Reina, Carlos III and Zanja. With “Infanta e/” the only row is “Infanta e/ Reina”. With “Infanta e/ Reina y” the only row is “Infanta e/ Reina y Carlos III”. Both screen checks and three selector checks failed. After f4b1d958 all five passed. A text choice now matches only another text choice with the same complete address. The first copy keeps its position.

For [TG-281](https://edua56621636.atlassian.net/browse/TG-281), run both commands at aff0b691, which includes the selector fix. Append a space to “Infanta e/” and the screen reads “No se encontraron resultados”. Only this client case failed. Four parser checks failed and two passed. With two trailing spaces after “e/” or “entre”, the first street was empty but the parser waited for the second one. With two trailing spaces after “y”, it returned a complete block with an empty final street. Trimming the end before matching preserves internal spaces and keeps the correct stage active.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 crossStreetChoices
pnpm --filter @tricigo/utils exec vitest run --maxWorkers=1 crossStreetWhitespace
```

With both changes all twelve new checks passed. The client regression group passed 66 checks in eight files, including the web guest flow. The focused geo and whitespace group passed 224 checks in three files. After adding the missing static fixtures to the sparse checkout, the utils suite passed all 2,169 checks in 115 files. Type checks passed for the rider and utils. Rider lint reported zero errors and 63 warnings outside the changes. Translation parity passed.

## Separate display issue

[TG-282](https://edua56621636.atlassian.net/browse/TG-282) remains open. With the synthetic location supplied by the screen harness, the baseline rendered “📍Infanta e/ Reina0 m”. These are still names without points. To reproduce on the current branch, add this assertion after waiting for “Infanta e/ Reina” in the first screen test, before pressing the choice.

```ts
expect(screenText()).not.toContain('0 m');
```

Review the display in AddressSearchInput separately. Suppress distance only while a row lacks a resolved point. Check that a real point at the current position still shows zero. This change leaves the component and its service imports untouched.

## Pending device checks

On Android and iOS, enter “Infanta e/” with and without a trailing space. Repeat with “entre”. When several suggestions are available, choose a later first street, then choose a later second street. Confirm that the first tap leaves the destination unset and the final tap asks for pin confirmation. Stop before requesting a ride. Native layout and live street data have not been verified.
