# TG-13 · Shared ride link on the rider app

1. Separate the current public link from the older mobile handler. Check
   the generated path, the root navigator and the registration of the
   mobile route. Leave the web tracking page and TG-246 alone.
2. Mount the mobile handler in isolation with fake HTTP responses and a
   router spy. Check loading, missing and empty results, the destination
   on success, going home, a replacement link and unmount during a read.
3. Reproduce transport errors separately from an empty successful read.
   Verify controls against disposable mutations. Record the difference
   between a simulated route and an actual OS link opening.

## Boundaries

The current sharing action in `apps/client/app/profile/safety.tsx` builds a
public `/track/share` URL. This check exercises only the older Expo screen
`apps/client/app/ride/share/[token].tsx`, registered by the ride stack.
The root layout exempts referral and promotion routes from the login
redirect. The mobile ride share route is outside those exemptions.

No account was signed in for this isolated screen test. The fake HTTP
handler can supply a synthetic row to exercise navigation. This does not
establish access to real data or test what opens on a signed-out phone.
The test does not open a URL, mount the root navigator or exercise the
web page. The mobile route requires dispatch review before a code change.

## Automated results

Rider 1.8.1, base `fa0d993e`, 2026-12-18 20:24 UTC. Two local runs with
the probes below each produced five passes and two failures.

| Scenario | Observation |
|---|---|
| No parameter | Home replaces the current route. No request is made. |
| Empty lookup | Loading gives way to the missing ride state. No detail read follows. |
| Successful lookup | The detail replaces the current route once. |
| Older result after a link change | The newer missing state survives. |
| Older result after unmount | The old handler requests no navigation. |
| TG-260, HTTP 503 | A temporary outage is reported as an invalid or expired link. |
| TG-261, same screen reused | The previous failure remains visible during the new read. |

The first five controls detected all four disposable changes to the
handler. Sending Home back, dropping the empty result, pushing the detail
and ignoring cleanup produced six failing assertions across the copies.

![Selected Vitest diagnostics](2026-12-18-tg13-mobile-share-route.png)

## Proposed correction for TG-260 and TG-261

**Goal.** If the older mobile route is retained, distinguish a failed
lookup from an empty result and only show the outcome for the current
link. Keep the existing destination, login policy and public web link.

**Decision before implementation.** Confirm with the product owner
whether to keep the registered Expo route. If it is retired, stop here
and separately plan compatibility for old links. Redirecting all mobile
requests to the web would also change signed-in navigation. It is not
needed for these two error states. Neither the web tracker in TG-246 nor
the root login guard should change as part of this fix.

### Files and steps after plan approval

1. In `apps/client/src/screens/__tests__/sharedRideLink.screen.test.tsx`,
   promote the two probes below to regression tests. Extend the 503 case
   to assert a visible recovery message, a working Retry and the absence
   of both missing-link strings. Test failures of both the initial lookup
   and the detail read. Add the acceptance cases below before editing the
   route.
2. In `apps/client/app/ride/share/[token].tsx`, replace the sticky error
   boolean in `RideShareTokenScreen` with loading, missing and unavailable
   states scoped to the current parameter and retry attempt. While the
   last result belongs to another parameter or attempt, render loading
   immediately. An absent parameter still renders missing without a read.
3. Keep the existing `rideService.getRideByShareToken` call and the
   effect cleanup. Treat a fulfilled null result as missing and a rejected
   read as unavailable. Consult the cancellation flag before every state
   update and navigation. Keep only one in-flight read per active attempt.
   Use a ref to guard against duplicate Retry taps before the next render.
   Increment a request generation on Retry and parameter changes. Match
   the generation before accepting any completion, including a failure.
   Clear the tap guard for the current attempt on failure or navigation. Invalidate the old attempt on Home,
   route changes and unmount. Never write link values to logs, analytics
   or persistent state.
4. Reuse `common:load_error`, `rider:common.retry` and
   `rider:common.go_home` for unavailable. Keep the existing rider
   `deeplink` strings for loading and missing. Keep the existing
   `router.replace` destinations on Home and success. Verify all three
   locales. No new copy, migration, native setting or dependency is
   planned.

### Acceptance and dispatch checks

- **TG-260.** A 503 at either read shows recovery, never the expired
  message. Two rapid taps start one retry. On recovery, a valid result
  replaces the loading route exactly once. A successful empty retry
  shows missing. A second outage keeps Retry available. Home exits once.
- **TG-261.** With a missing or unavailable result for B, move to A and
  hold its lookup. Only loading is visible. Repeat with an outstanding
  B read and resolve it last, both as success and failure. Neither may
  change A or navigate after unmount. Include the sequence A → B → A
  to catch checks comparing only the parameter value.
- **Dispatch checklist.** Use synthetic reads only. Assert that a retry
  repeats the link lookup without changing ride state, amounts, times,
  location or offers. Leave terminal rides terminal and preserve the
  existing detail screen for a resolved ride. Connection recovery is a
  manual read retry. No dispatch creation, timers, Realtime subscriptions,
  matching, GPS or driver presence changes are involved.
- **Parity and rollback.** Verify that the sharing action still emits the
  web path, the ride stack still registers the old handler and the login
  redirect stays intact. Driver, web, panel and API code remain unchanged.
  If the fix regresses navigation, revert only the handler correction and
  retain the reproducible cases for investigation.

## Verification commands for the reviewer

Run from the repository root on the PR branch with dependencies installed.
These commands exercise the five existing controls, related detail tests
and repository review tooling. The two failing probes are separate.

```bash
rg -n 'RideShareTokenScreen|getRideByShareToken|setError|router.replace' 'apps/client/app/ride/share/[token].tsx'
rg -n 'inPublicDeepLink|share/|track/share' apps/client/app/_layout.tsx apps/client/app/ride/_layout.tsx apps/client/app/profile/safety.tsx
rg -n 'async getRideByShareToken|async getRideWithDriver' packages/api/src/services/ride.service.ts
printf '%s\0' 'apps/client/app/ride/share/[token].tsx' | node scripts/review-areas.mjs --stdin
corepack pnpm --filter @tricigo/client exec vitest run --project screens sharedRideLink rideDetail --maxWorkers=1
node --test scripts/cross-review-tricigo.test.mjs
```

On the QA branch based on `fa0d993e`, these checks selected dispatch
for the route path alone. The 24 screen tests and 37 review adapter
tests passed. These are author checks. After implementation rerun these
checks, the complete client suite, type checking, lint and i18n parity.
Use the read-only dispatch reviewer and then the independent code review
on committed changes before requesting implementation approval.

## Plan review

Work ID `tg-260-261-mobile-share-plan`. Independent plan review is pending.
Both the runner lookup and context command exited 2 because the personal
cross-review runner is absent in the author environment.
No review round or verdict is recorded. Run the following on a configured
checkout with the personal runner installed. The note and context go
outside the repository. Follow the commands the tool prints, then record
the verdict, findings and dispositions here before implementation.

```bash
node scripts/cross-review-tricigo.mjs runner --caller codex
review_dir=$(mktemp -d)
printf '%s\n' 'Review the older rider link lookup and retry plan. Route retention and same-screen reuse on devices are unconfirmed. The web tracker and login policy stay unchanged.' > "$review_dir/note.md"
node scripts/cross-review-tricigo.mjs context --kind plan --work-id tg-260-261-mobile-share-plan \
  --plan-file docs/superpowers/plans/2026-12-18-tg13-mobile-share-route.md \
  --areas dispatch --note "$review_dir/note.md" --out "$review_dir/context.md" --caller codex
```

## Reproduction

In a disposable checkout of this PR, the command below copies the committed
suite alongside the original and appends the two probes from this document.
The temporary test is removed on exit. Expect five passes and two failures
on the current handler. A nonzero test exit is expected only for the two
named failures. An import failure or a missing test is not a reproduction.

```bash
(
  set -eu
  plan=docs/superpowers/plans/2026-12-18-tg13-mobile-share-route.md
  tests=apps/client/src/screens/__tests__
  probe=$(mktemp "$tests/sharedLinkProbe.XXXXXXXX.screen.test.tsx")
  trap 'rm -f -- "$probe"' EXIT
  cat "$tests/sharedRideLink.screen.test.tsx" > "$probe"
  awk '/^```tsx$/{copy=1;next} /^```$/{copy=0} copy' "$plan" >> "$probe"
  corepack pnpm --filter @tricigo/client exec vitest run --project screens "$(basename "$probe")" --maxWorkers=1
)
```

```tsx
it('keeps a server outage distinct from an invalid link', async () => {
  backend.onPath('/rest/v1/rides', () => json({ message: 'Unavailable' }, { status: 503 }));
  await renderScreen(Host);
  await flush();
  expect(queryAllByText(tr('deeplink.ride_not_found_desc', { ns: 'rider' }))).toHaveLength(0);
});

it('replaces a missing result with loading while checking another link', async () => {
  const settle = holdFirstRead();
  setSearchParams({ token: 'example-b' });
  await renderScreen(Host);
  await flush();
  expect(getByText(missing())).toBeTruthy();
  setSearchParams({ token: 'example-a' });
  await act(async () => { refresh(); });
  await flush();
  try {
    expect(getByText(loading())).toBeTruthy();
    expect(queryAllByText(missing())).toHaveLength(0);
  } finally {
    await settle([]);
  }
});
```

## Device follow-up

Confirm whether the product still supports the older mobile route.
Check the installed app's handling of a test link on Android and iOS
with the app cold and already open. For TG-261 check whether the same
screen instance is reused. If supported, distinguish a temporary failure
from an absent ride and clear the previous error when loading a new link.
A public link opened in the browser is a separate check.
