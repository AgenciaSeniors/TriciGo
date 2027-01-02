# TG-282 · Distance on address suggestions

1. Mount the rider search with synthetic location and cross-street responses.
   Check the first and second completion rows before a point is known.
2. Cover a saved place at the exact origin and another nearby. Confirm
   that a missing point and a measured zero have different outcomes.
3. Restrict the change to the distance field in AddressSearchInput after
   row selection. Keep the selector, parser, formula, order and pin flow
   unchanged. TG-278 and TG-281 are covered independently by #1685.
4. Repeat focused and adjacent rider tests, type checking and lint.
   Verify the interaction with #1685 separately from the baseline.

## Results

The shared distance function uses zero for a non-finite input. The
component now keeps distance null when a completion still needs resolution
or the candidate has no usable position. The existing rendering rule
continues to show a measured zero.

On `5010211f` with the new tests, both incomplete queries incorrectly
showed 0 m. The saved places at the origin and 111 m away were correct.
The focused suite passed after the change. The four related screen suites
passed 34 tests in total. Client type checking passed. Lint reported
63 warnings in unchanged files and no errors.

```sh
pnpm --filter @tricigo/client exec vitest run --project screens addressSearchDistance --maxWorkers=1
pnpm --filter @tricigo/client exec vitest run --project screens addressSearchDistance addressSearchClean addressSearchFallback addressDetailsSheet --maxWorkers=1
```

In a separate snapshot of the same base, I applied the #1685 patch
at `254642de` and copied in the component and test. Running the following
command passed 22 tests in four files.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 crossStreetChoices addressSearchDistance searchRowSelection
```

In that copy, suppressing every zero failed the origin case. Replacing
every measured distance with zero failed the 111 m case. Both changes
were discarded. The test uses jsdom, the Expo location stub and local
HTTP responses. On Android and iOS, check both completion steps and
a known nearby place, then confirm selection and pin behavior.
