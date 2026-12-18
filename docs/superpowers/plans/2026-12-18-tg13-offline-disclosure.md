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
