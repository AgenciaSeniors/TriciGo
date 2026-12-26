# TG-43 · Check national search after merging history

R6-01 requires the Havana result to remain visible without a Cuban origin.
The original round recorded it in sixth place. The first result can be in
Camagüey. The earlier preflight's "comes first" is too strict.
R7-02 requires a nearby history entry with the same normalized name as a
visible search result to appear once. Similar text alone is insufficient.

## Plan

Exercise AddressSearchInput with simulated location and HTTP. Repeat the same
national query with zero, one and two unrelated recent matches. Verify the
Havana result survives. Separately compare a normalized duplicate with the
two different hotel names from the Android observation. Verify the selected
point, not just the label. Check a temporary regression in a disposable copy.

For the initial reproduction use only a new screen test. Do not change
ranking, history, network calls, money, access, dispatch or device records.
No live search or real accounts. Repeat on a phone or emulator separately.

## Verification commands for the reviewer

```sh
pnpm --filter @tricigo/utils exec vitest run qaRound6 qaRound7
pnpm --filter @tricigo/client exec vitest run searchRowSelection addressSearchHistoryCap searchCategoryRepeats --maxWorkers=1
```

## TG-408 · Preserve space for already selected rows

Reproduced with one and two recent matches. The first cap puts the provider
row for the Havana neighborhood into the sixth slot. The display cap then
counts history against the same six slots and drops that row. Camagüey stays.

The follow-up change is limited to the scrollable list in AddressSearchInput.
For national searches, allow the existing two history slots in addition to
the search results. Keep the current list size for a Cuban origin or for
history alone. Preserve the same search order, point and pin confirmation.
Do not edit the route, services, category rules, ranking, location handling,
visual styles or the original verification status. Record a separate QA entry.

Exercise a third recent to check the history limit, a local search to check
the unchanged cap, and a normalized duplicate to check selection. The main
risk is a longer list with the keyboard open. Verify scrolling, attribution,
read-out and pin confirmation manually on Android and iOS.

## Reproduction and checks

On `52b8b410`, the three cases with matching history failed on the missing
“Reparto Antonio Güiteras”. Zero history, the local-origin control and both
hotel checks passed. With the display allowance all seven passed. Choosing
the Havana row sends the same neighborhood point to the callback and asks
for pin confirmation. With three matching recents only two history rows show.

“Hotel Nacional” and “Hotel Nacional de Cuba” stay separate under the existing
rule. “Hotel Nacional de Cuba.” from history collapses into the provider row
for “Hotel Nacional de Cuba” at the nearby point. These synthetic fixtures
cannot establish the physical identity of the places in a device capture.

The route and its services include protected areas. This change only allocates
space in the search sheet. It leaves selection, pricing, access, dispatch,
network calls and the partner carousel unchanged. The new test also passed
with the independent placeholder color edit from PR #1578 applied to the
component in a temporary copy.
