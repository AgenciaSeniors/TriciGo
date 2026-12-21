# TG-7 · Separate the Expo passenger home by platform

## Decision and scope

Keep the same Expo route and the **new** Cuban Modern rider design. Extract the
Expo browser implementation instead of deleting it. It has its own booking,
guest search and recovery behavior. The site in `apps/web` is a separate product
surface. This plan covers a mechanical split and its tests. It changes no fare,
promotion, permission, map provider, native dependency, dispatch rule or server
call. Further visual changes require separate before/after evidence.

[Audit](https://edua56621636.atlassian.net/browse/TG-7?focusedCommentId=10326) ·
[Visual reference](https://github.com/AgenciaSeniors/TriciGo/pull/1961)

## Coordinate before moving code

On master `757db753`, `apps/client/app/(tabs)/index.tsx` has 6,975 lines.
Five open changes touch it. Recheck Jira reservations, current heads and diffs
before implementing. Extract from the current integrated source after the
affected hunks are free. Never copy a snapshot over another author's work.

| PR and inspected head | Boundary to preserve |
| --- | --- |
| [#1931](https://github.com/AgenciaSeniors/TriciGo/pull/1931) · ae47bb142 | Removes ReviewingView and changes RideChoices. Do not bring back the review step if this lands. |
| [#1923](https://github.com/AgenciaSeniors/TriciGo/pull/1923) · 15010226b | Orange contrast in web, selection and radar. |
| [#1578](https://github.com/AgenciaSeniors/TriciGo/pull/1578) · fe83cb687 | Selection contrast and theme values. |
| [#1524](https://github.com/AgenciaSeniors/TriciGo/pull/1524) · b66b8a0c2 | First promotion between idle and selection. |
| [#1474](https://github.com/AgenciaSeniors/TriciGo/pull/1474) · 79fd8da64 | Searching view and money display. |

Also check [TG-100](https://edua56621636.atlassian.net/browse/TG-100)
and [TG-115](https://edua56621636.atlassian.net/browse/TG-115) before moving
idle content. Reclassify the full path set and all service dependencies if the
base changes. Keep review history intact.

## Implementation sequence after plan review

1. **Characterize the route.** Add a failing boundary check for HTML or Expo
   browser component imports in the native home graph. Check both platform
   resolutions of the route against real module paths. Verify the browser
   resolves the web implementation and iOS and Android resolve the native one.
   Before the split the same module includes both. Preserve the existing
   native and browser behavior suites as controls.
2. **Split the platform entry.** Keep `app/(tabs)/index.tsx` as the only route.
   Re-export the default from `../../src/screens/home/PassengerHome`. Under
   `apps/client/src/screens/home/` use `PassengerHome.tsx` as the native fallback
   and `PassengerHome.web.tsx` for Expo web. No barrel importing both variants.
   Both render the shared `RideChoices.tsx` exactly once before their platform
   content. Preserve fragment order, the native-only resume condition, disabled
   state, selected ride, pending reviews and draft scope. Do not add a screen
   wrapper or a second safe area.
3. **Move web code together.** Keep WebHomeScreen, WebSearchingState, the web
   map, address and active ride components, location presets, knownPoint,
   browser CSS, service and delivery lists in the browser graph. Recalculate
   relative asset paths from the new directory and verify each required image
   resolves on the actual platform. Keep server time, the web search heartbeat
   and its cleanup, lost-response recovery and the active ride key intact.
4. **Separate native views.** Move NativeHomeScreen with the picker state,
   animation and existing branch order. Extract IdleView with its styles,
   SelectingView with its service and keyboard helpers, and SearchingView with
   RadarPulseAnimation and isSameSearch. Share picker types through a type-only
   import. Keep a still-live ReviewingView and its helpers only if present in
   the integrated base. Move functions at module scope so re-rendering does
   not recreate component identities. Do not remount the map behind the picker.
5. **Keep guards effective in each commit.** Update the five source readers
   below in the same diff as their targets. Run the complete client suite, type
   check, lint and locale parity. Inspect clean native and Expo web bundles
   and smoke test the route on all three platforms before requesting review.

## Checks that can silently lose coverage

- `src/__tests__/a11yLabels.test.ts` must scan the moved interactive elements.
  Keep the service/payment and category/vehicle assertions in
  `qaRound6Ui.test.ts` and `qaRound9.test.ts` on the actual selecting view.
  Update `untranslatedText.test.ts` only for the exact literal and file where
  it remains. Do not allowlist whole folders.
- `src/components/__tests__/qaRound2Copy.test.ts` slices the old file between
  function names. Read each moved view directly. Require nonempty key sets
  and keep the delivery, search and three-language assertions.
- Vitest uses the default module resolver. Setting `Platform.OS` after import
  cannot switch the loaded module. Explicitly import the web entry for the web
  cases in confirmedRate, scheduleRideExpoWeb, scheduleRideWebBuild,
  scheduleRideWebBuildCaller, webGuestSearch and zoneMinimumExpoWeb. Keep
  the native cases on the route. In scheduleRide the web alert check targets
  ride detail, so do not switch every test that mentions the platform.
  Check actual Metro selection independently of these explicit imports.

## Failure cases and acceptance

- Leave `useRideInit` in `app/_layout.tsx`. The native poll and search heartbeat
  are owned by the watcher in `src/hooks/rideWatcher.ts`, even though an
  older comment in WebHomeScreen mentions useRideActions. With synthetic
  timers, test leaving selection, changing tabs, reconnect, logout and switching
  users. Reject stale updates and leaked timers. For the web view alone, verify
  the initial touch and 10-second interval for a single search, cleanup when
  the ID changes or the view unmounts, and no view-level beat with slot tracking.
- Keep the selected ride key on search and completion and the assignment key
  on active rides. Test a guest and a personal ride, a disabled second tap,
  cancellation racing acceptance or redispatch, and a delayed reply after a
  different search is displayed. Never submit the previous cancellation.
- Confirm recovery after offline booking, missing rates, insufficient balance,
  delivery instead of a ride, and a scheduled ride across time zones. Compare
  request counts and payloads against the baseline. No extra charge, promotion
  reuse, local fare decision or accidental real request.
- Capture both themes at 360 dp and enlarged text with the new tokens. Check
  the return card, keyboard, pin picker, map gestures, loading, empty and error
  states. Compare Android on a small phone and iOS via TestFlight. Exercise Expo
  web separately, including reload during search. Record mock and physical
  evidence separately. If a platform fails, revert the extraction and coupled
  tests together without altering stored rides.

## Verification commands for the reviewer

From a checkout with workspace dependencies, run in Bash at the repository
root. The syntax inventory counts opening and self-closing intrinsic tags once.

```bash
printf '%s\n' 'apps/client/app/(tabs)/index.tsx' | node scripts/review-areas.mjs --stdin
node <<'NODE'
const ts = require('typescript');
const file = 'apps/client/app/(tabs)/index.tsx';
const sf = ts.createSourceFile(file, require('node:fs').readFileSync(file, 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
for (const fn of sf.statements.filter(ts.isFunctionDeclaration)) {
  let html = 0;
  const visit = node => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        /^[a-z]/.test(node.tagName.getText(sf))) html++;
    ts.forEachChild(node, visit);
  };
  visit(fn);
  if (html) console.log(fn.name.text, html);
}
NODE

(
set -e
cd apps/client
mapfile -t cases < <(git grep -lF 'app/(tabs)/index' -- 'src/**/*.test.ts' 'src/**/*.test.tsx' | sort)
((${#cases[@]} > 0))
printf '%s\n' "${cases[@]}"
../../node_modules/.bin/vitest run --no-cache --maxWorkers=2 "${cases[@]}"
../../node_modules/.bin/vitest run --no-cache --maxWorkers=2 searchHeartbeat.test rideWatcher
)
```

On `757db753` the two functions account for all 194 intrinsic tags
(WebSearchingState 77, WebHomeScreen 117). The route reference scan passed
358 tests in 35 files. The watcher checks passed 102 in nine files. These
are baseline checks with synthetic data. After the split keep the original
test list as well as scanning the new paths. A shorter list from the old
pattern does not prove coverage.

## Plan review

Pending. The route and imported services map to access, dispatch and money.
Run the independent plan review for all three before product or test edits.
The cloud checkout lacks the cross-review runner. The later implementation
needs a separate review of the complete code range and device evidence.
