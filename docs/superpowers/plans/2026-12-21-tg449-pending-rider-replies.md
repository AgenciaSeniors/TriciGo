# TG-449 · Pickup replies during rider chat lookup

## Goal and evidence

[R8-08 on TG-43](https://edua56621636.atlassian.net/browse/TG-43?focusedCommentId=13958)
passes after the ride status arrives. [TG-449](https://edua56621636.atlassian.net/browse/TG-449)
tracks the earlier interval. On master `757db753`, leave ride A accepted in the store and
open chat for ride B while B is already in progress. The lookup targets B correctly.
Until its response arrives the rider can see three pickup replies and the thank-you reply.
Only the thank-you reply should appear during that interval.

The iOS simulator report used a synthetic notification route in Spanish. A deferred
fake REST response also reproduced this in the rider screen harness in Spanish, English
and Portuguese. All nine combinations of locale and eventual status (accepted,
in progress, completed) exposed the pickup replies before resolution. All nine
settled correctly. Neither check exercised actual push delivery or sent messages.

## Proposed change after plan review

1. Add a deferred response in a separate rider screen test under
   `apps/client/src/screens/__tests__/`. Use the existing fake backend and suppress
   subscriptions as in `chatQuickReplies.screen.test.tsx`. Keep A in memory, assert
   that B is requested, record every visible reply by translated button label,
   release the request and assert both snapshots. Run on master to see the early
   snapshot fail. The six checks in #1925 cover separate, settled cases.
2. In `apps/client/app/chat/[rideId].tsx`, filter the return value of
   `getQuickRepliesForRole('rider', rideStatus)` before mapping labels. Keep each
   preset when `rideStatus != null || !preset.beforePickup`. Derive the visible
   list and the lookup of the Spanish message from the same state. Avoid queuing a
   raw preset key on a stale tap. Cover a missing key with a no-send assertion.
3. Leave the role selector contract in `packages/utils/src/chatQuickReplies.ts`
   intact. Other callers rely on the unfiltered role list when no status is
   supplied. Keep the existing ride ID check and preserve the composer while the
   status is unknown. Keep server closure authoritative. Avoid changing the poll
   interval, ride service, block/report actions, persistence or delivery retries.
   This is independent of TG-402. The placeholder color in #1578 also touches
   the route. Recheck both changes together before delivery.

## Acceptance and risks

- Pending, missing row and failed first read show only the neutral reply. Recheck on
  successful polling after reconnect. A prior response for A must never unlock B.
- Accepted and arrived at pickup show all four replies. In progress and arrived at
  destination show only the thank-you reply. Completion hides both bar and composer.
  Exercise the transitions with chat already open in all three locales. Preserve
  Spanish outgoing text for translated labels using a local fake service.
- The rider route calls blockService (access). The unchanged status hook and its
  dependencies also involve dispatch. Do not alter the hook, ride lifecycle,
  message access, fees or permissions. Recheck the full diff and imports before
  implementation and before requesting independent code review.
- Repeat on Android and iOS with controlled fixtures. Hold B's response, capture
  the full horizontal reply list before and after, then switch rides mid-request.
  Record app build and locale. Separately verify actual notification entry in an
  authorized QA environment. Keep real contact details and messages out of artifacts.

## Verification commands for the reviewer

Run from a checkout with workspace dependencies installed.

```sh
git grep -n 'getQuickRepliesForRole(' -- apps packages/utils/src
printf '%s\n' 'apps/client/app/chat/[rideId].tsx' 'apps/client/src/hooks/useRideChatStatus.ts' | node scripts/review-areas.mjs --stdin
pnpm --filter @tricigo/utils exec vitest run --no-cache --maxWorkers=1 chatQuickReplies
pnpm --filter @tricigo/client exec vitest run --no-cache --maxWorkers=1 chatQuickReplies chatDelivery useRideChatStatus qaRound8Ui
```

These controls cover the selector contract and known-status behavior. For the
deferred case, in a temporary copy of the rider screen test register a handler for
`/rest/v1/rides` waiting on a manually resolved promise. Call `renderScreen`
with B in route params, assert the GET filters on B, then inspect labels before
resolving the promise. The current hook returns null at this point. The selector
explicitly preserves every role reply for null. Check the resulting screen again
after resolving inside React act. Run the controls and deferred tests together
after the fix, then check client types, lint and locale parity.

## Plan review

Pending independent access and dispatch review. The opposite-model runner is
unavailable here. Product code and automated suites are unchanged.
