# Review of Codex pull requests, round c20

Reviewer: Claude (opposite model). Read only: no Codex branch was changed or merged.
Every head below matched the head listed in the request when fetched on 2026-12-19.
Base for each PR is `git merge-base origin/master origin/<branch>`. Tests were run with
`node ../../node_modules/vitest/vitest.mjs run <files>` from the app folder, and `tsc --noEmit`
in each touched app or package, in a separate worktree with `pnpm install --frozen-lockfile`.
"Fails on base" means the non-test files were reverted to the base and the new tests run again.

## #1740 `codex/tg-335-driver-stars-plan-c20` (724b7eb55de2)

**OK.** Docs only (one plan file). Checked against `a42a5461`: the radio labels in
`RiderRatingSheet.tsx:186` are the hardcoded English `${star} star(s)` on every language (10 of 15
names wrong for es and pt, as stated), the state is `accessibilityState.selected`, not `checked`,
`rider:ride.rate_stars_*` exists in es, en and pt with the plural forms, the `star()` helper in
`tripCompleteRating.screen.test.tsx:105` matches English only, and `driver:ride.rate_rider` exists in
all three locales. The plan says approval and device results are pending; nothing is claimed done.
No tests to run.

## #1741 `codex/tg-326-first-tap-plan-c20` (993f2669f4fd)

**OK.** Docs only. Checked against the base: the Earnings `ScrollView`
(`apps/driver/app/(tabs)/earnings.tsx:218`) and the Help `FlatList`
(`apps/client/app/profile/help.tsx:240`) have no `keyboardShouldPersistTaps`, while the shared
`Screen` scroll view already uses `handled` (`packages/ui/src/Screen.tsx:129`), so limiting the
change to those two lists is consistent. The RN 0.83.4 behaviour described for omitted / `handled`
/ `always` matches ScrollView. Both test files the plan names exist. Native checks are marked
pending. No tests to run.

## #1742 `codex/tg-328-support-reply-plan-c20` (928eaaefb984)

**OK.** Docs only. The behaviour table matches the base code: client `ticket-detail.tsx:77-78`
only calls `logger.warn`, driver `ticket-detail.tsx:75-76` only calls `console.warn`, both clear the
draft with `setMessageText('')` after the insert whatever was typed meanwhile, and web
`support/[ticketId]/page.tsx:86-92` clears first and restores the trimmed body on failure (which
overwrites a second draft). Review and implementation are stated as pending. No tests to run.

## #1743 `codex/tg-333-status-colors-c20` (4835b73cf57e)

**OK.** `packages/ui/src/StatusBadge.tsx` now uses the opaque `colors.<variant>.light/dark` pair
from `@tricigo/theme`, swapped in dark mode, with inline colors so the `Text` default class cannot
win; `neutral` keeps its old classes, as the plan scopes it out. No mobile caller passes a
background in `className`, so the inline `backgroundColor` overrides nothing in use. Admin uses its
own `StatusBadge` (domain/status), not this one. JS only, no native config or `app.json` change:
can ship by OTA. `statusBadgeContrast.screen.test.tsx`: 8/8 pass; on the base 6/8 fail (dark success
and dark warning already passed). `tsc --noEmit` clean in `packages/ui`, `apps/driver`,
`apps/client`.

## #1744 `codex/tg-329-error-navigation-c20` (803abd817b9a)

**OK.** Docs only. All eleven guard lines in the table were checked on `d18ddd4e` and each one
returns a bare `ErrorState` at the stated line, including the two special guards
(`client blocked-users:100` `error && !confirmed`, `driver vehicles:116` `error && !vehicles`).
The correction is stated as pending review. No tests to run.
