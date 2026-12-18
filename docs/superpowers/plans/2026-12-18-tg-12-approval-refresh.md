# TG-12 · Driver approval on return to the waiting screen

## Scope of this QA pass

Reproduce driver report 1 on the real waiting screen with the in-memory stores,
the router spy and the fake HTTP backend. Distinguish a successful scheduled poll
from an immediate refresh on return. Check whether an earlier response can send
the driver back into registration. Do not edit application code in this QA pass.

## Current routing

- `apps/driver/app/onboarding/pending.tsx` reads the profile on mount and every
  15 seconds. It routes an approved driver to `/(tabs)` after updating the driver
  store. A profile with `pending_verification` goes to the missing onboarding step.
  TG-72 separately guards a missing row when the driver already applied.
- `apps/driver/src/hooks/useAuth.ts` can update the store via Realtime.
  `apps/driver/app/_layout.tsx` directs approved drivers from the auth group to
  the tabs. It leaves drivers already inside onboarding on that stack. The waiting
  screen still owns the transition from pending to approved.

## Acceptance for a subsequent fix

- On the first focus, each refocus and each return to the foreground while
  focused, request the current driver's status immediately. Keep the 15-second
  fallback while visible. Do not start duplicate checks on mount.
- A fresh approval updates the store before a single replacement to the tabs.
  A stale unsent profile must never undo that navigation. An error, no session
  or an empty response for a known applicant keeps the existing TG-72 behavior.
- A response from a previous screen or account cannot update the store, show a
  rejection reason or navigate. No change to permission checks, auth, the
  backend, dispatch, fares, wallet operations or approval decisions.

## Files and risks for implementation

1. Reproduce the four failures below first. Add them to the driver screen suite.
2. In `apps/driver/app/onboarding/pending.tsx`, pair a focused lifetime with
   AppState and the existing poll. Model the callbacks on `useRefreshOnFocus`;
   that helper alone also fires on foreground when a route is blurred. Remove
   listeners and stop the interval on blur or unmount. Invalidate obsolete
   results on background, blur, identity changes and successful navigation.
3. Use a request generation within the focused lifetime. Check the generation
   and current user before each navigation, store update or local write,
   including after the session and rejection-reason reads. Fence the result
   against a newer profile received via Realtime. Keep the existing route
   mapping and gate the single successful replacement before writing the store.
4. Avoid starving slow connections. An interval tick must not keep replacing a
   request that takes more than 15 seconds. Bound the wait for hung reads, let
   explicit returns supersede older polls, and verify recovery after an error.
5. Run the full driver suite. On a QA device, switch apps during review and
   return after approval, then repeat over a slow connection. Capture what
   happens before the next poll. Record the build and time in TG-12.

## Verification commands for the reviewer

```sh
pnpm --filter @tricigo/driver test onboardingForm pendingApproval
pnpm --filter @tricigo/driver check-types
printf '%s\n' apps/driver/app/onboarding/pending.tsx | node scripts/review-areas.mjs --stdin
```

## Reproduction before implementation

With the waiting screen from `97b084b7`, four baseline cases pass. Approval
arrives by the next 15-second poll after a refocus or app return, a failed read
can recover, and unmount stops future polls.

Four stronger requirements fail. Both immediate returns still show
`under_review`. A stale unsent response arriving after the approved screen
unmounts requests `/onboarding/personal-info` after `/(tabs)`. An approval
that arrives after unmount still requests `/(tabs)`. The spy records navigation
requests. A phone test must determine which screen stays visible.

Run the following in a disposable checkout from the repository root. This
copies the four passing tests and appends the four regression cases to a
temporary screen test. Before the fix expect **4 failed, 4 passed**. When
implementing the change, move these cases into the suite and expect all eight
to pass. Keep the delayed-response scenario independent of polling policy if
the implementation serializes polls, by triggering the newer read on refocus.

```sh
(
  set -eu
  plan=docs/superpowers/plans/2026-12-18-tg-12-approval-refresh.md
  tests=apps/driver/src/screens/__tests__
  probe=$(mktemp "$tests/pendingApprovalProbeXXXXXX.screen.test.tsx")
  trap 'rm -f "$probe"' EXIT
  cat "$tests/pendingApproval.screen.test.tsx" > "$probe"
  sed -n '/^```tsx$/,/^```$/p' "$plan" | sed '1d;$d' >> "$probe"
  pnpm --filter @tricigo/driver test "$(basename "$probe")"
)
```

```tsx

it.each(['focus', 'foreground'] as const)('enters immediately on %s', async (via) => {
  await returnAfterApproval(via);
  expectApproved();
});

it('ignores a late unsent row after a newer approval', async () => {
  let finish!: () => void;
  backend.onPath(profiles, (req) => new Promise<Response>((resolve) => {
    finish = () => resolve(restRowsResponse(req, [{ ...waiting, status: 'pending_verification' }]));
  }));
  const screen = await renderScreen(PendingScreen);
  await flush();
  backend.onPath(profiles, (req) => restRowsResponse(req, [approved]));
  await advance(15_000);
  expectApproved();
  await screen.unmount();
  finish();
  await flush();
  expectApproved();
});

it('ignores an approval already in flight at unmount', async () => {
  let finish!: () => void;
  backend.onPath(profiles, (req) => new Promise<Response>((resolve) => {
    finish = () => resolve(restRowsResponse(req, [approved]));
  }));
  const screen = await renderScreen(PendingScreen);
  await flush();
  await screen.unmount();
  finish();
  await flush();
  expect(router.replace).not.toHaveBeenCalled();
  expect(useDriverStore.getState().profile).toMatchObject(waiting);
});
```

## Plan review

Work ID `tg12-approval-plan` is pending independent review. The personal
cross-review runner was unavailable during the QA pass, so no verdict was
issued. The screen's existing service calls select access, money and dispatch.
This approval investigation changes tests and documentation only.
