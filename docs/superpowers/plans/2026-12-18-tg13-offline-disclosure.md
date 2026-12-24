# TG-13 item 15 · Rider connectivity notice

## Scope

Check the accessibility semantics of the passenger app's offline notice in isolation. On
`08c1c3e0`, `apps/client/src/providers/app-providers.tsx` mounts `OfflineBanner`.
The header always exposes a button and an expanded state. Its press handler does
nothing when `getPendingMutations()` returns no rows.

## Test first

1. Mount the real component offline with an empty in-memory queue. Check that
   “Sin conexión · reintentando” remains a polite live notice without a button,
   expansion state or keyboard tab stop. Verify the online empty case is silent.
2. Restore a synthetic queued review while offline. Expand and collapse the
   details and check the exposed state against the visible rows. Drain the
   queue while expanded, then restore another entry without remounting.
3. If reproduced, render a static header for the empty case and prevent a later
   batch from inheriting a stale open state. Keep translations, layout, safe
   area, sync progress and nonempty interactions intact.
4. Repeat the focused test and the nearby banner, offline and connectivity
   tests with one worker. Check client types, lint, locale parity, review areas,
   shared QA entries and the PR gate on the complete diff.

The test uses the existing queue storage adapter in memory. It never registers
a handler, submits a review, opens a session or calls a server. No change to
queue storage, retries, network detection, driver, website or shared UI. The
screen harness can check DOM roles. Native TalkBack and VoiceOver need a separate
device check.

## TG-303 reproduction and evidence

On 2026-12-18 at 23:03 UTC, the client 1.8.1 screen harness rendered React
Native Web in jsdom with Android platform flags. The queue fixture uses
`initOfflineQueue` and a synthetic in-memory storage snapshot. An empty array
followed by a second snapshot exercises the real subscription on the same
mounted banner. This simulates a queue transition independently of any action
that might produce or consume a row.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 offlineBannerDisclosure
```

| State | Test commit `545761a9` | Fix `8f561268` |
| --- | --- | --- |
| Offline with no rows | Focusable button with no action | Polite notice without a button or tab stop |
| Online with no rows | Hidden | Hidden |
| First row arrives | Missing DOM expansion state | Collapsed, expanded and collapsed on successive presses |
| Two rows become one, then none | Last row leaves an empty button | Last remaining row stays open until the queue empties, then the control disappears |
| New batch after an expanded list empties | Review details already visible | New batch starts collapsed |

Four tests failed before the fix and all five passed after it. With pending
items, the component passes `aria-expanded` to Pressable. The installed native
Pressable maps this prop to `accessibilityState.expanded` and React Native Web
passes the value to the DOM. When no rows remain, a View keeps the layout
without the focusable control. The existing queue notification also clears
the local expanded flag.

The related run passed 38 tests across five files, including safe-area placement,
the three language variants and Home recovery.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 offlineBanner riderOfflineWallet connectivity
```

## Device retest

On a test device with no pending actions, enable TalkBack or VoiceOver and
disconnect. Navigate to “Sin conexión · reintentando”. Check that it can be
read without a button hint or an instruction to double tap. Reconnect and
verify the notice disappears. For a local build with a synthetic queue,
inspect the expansion announcement and confirm that only the open batch
reveals its details. Keep real actions disabled. No native device, network
interruption during a ride or physical cold start was tested in this run.
