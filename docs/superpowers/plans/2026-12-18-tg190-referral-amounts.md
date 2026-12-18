# TG-190 · Distinguish missing referral settings from saved zeros

[Issue](https://edua56621636.atlassian.net/browse/TG-190) ·
[First reproduction](2026-12-18-tg15-referral-amounts-qa.md)

## Goal

Keep the effective rider amount consistent across opening the admin Referrals
card, saving another amount and reopening it. A confirmed save followed by
an unavailable read must never invite a repeat of the write. Keep all
authorization, payment decisions, amount units and defaults unchanged.

## Findings on 90262412

- The only application caller of `setReferralAmounts` is
  `apps/admin/src/components/referrals/ReferralAmountsCard.tsx`. It saves
  changed keys and installs the returned snapshot as both draft and baseline.
  A thrown error leaves the edited draft in place for another save.
- `packages/api/src/services/referral.service.ts` uses 500 for an absent or
  unreadable rider base and zero for the other keys. A successfully read
  numeric zero or string "0" is a real value. A failed read throws.
- Migration 00666 lines 202–205 returns all four keys, coalescing an absent
  row to zero. This is the repository contract used in the simulation.
  JSON null and a missing row produce different replies. A zero for an
  untouched rider base is indistinguishable from an explicit zero saved by
  someone else. Keeping a cached 500 would hide a legitimate change.
- When a success reply omits the amounts object, the service already reads
  again. If that read fails the UI treats it as a save failure. This is a
  fallback path. The normal 00666 response includes the object.

## Reproduction and controls

On an isolated archive of the base with fake HTTP, the normal 14 screen tests
and 31 service tests passed. Separate investigation probes yielded 8 failed
expectations and 22 passing cases. Several checks exercise the same cause.
The expected post-save read below is a proposed behavior, not a claim about
what the database contained during a real save.

1. Repeat the first reproduction as marketing, admin, super_admin and operator.
   Start with rider base absent, JSON null, 0, "0" or 500. Change only the
   driver value from 100 to 200. Return the updated four-key snapshot, using
   zero for absence. All three editors show 500 → 0 → 500 for absence.
   The operator cannot edit. All other initial values pass. An initial HTTP
   503 followed by a retry also recovers for absence, 0 and 500 without writes.
2. With the base absent on open, return exactly the same acknowledgement
   with rider zero for each trial. Prepare the subsequent GET to return
   absence, 0 or 900. Expect 500, 0 or 900 respectively. The current UI always
   displays zero and never issues that GET. Saving the base itself to zero
   works and must keep working.
3. Repeat after a positive acknowledgement, first with the ambiguous snapshot
   and then without the amounts object. Fail the next GET with HTTP 503. In
   the first case there is no read. In the second there is a read but Save
   becomes enabled. Neither presents a read-only retry.
4. In the omitted-object case make the next GET return a later edit of 300.
   Press Retry if available, otherwise press the enabled Save button once.
   The old screen posts 200 again. Assert one POST and 300 after recovery.
   This required a second user action. No automatic duplicate was observed.

## Proposed change after independent approval

1. Extend `packages/api/src/services/__tests__/referral-amounts.test.ts` and
   `apps/admin/src/screens/__tests__/referralAmounts.screen.test.tsx` first.
   Use the existing fake backend. Assert the exact changed-key payload, request
   counts, read-only behavior, both fields after reopening and no repeat write.
2. Keep the service signature and its current handling of rejected RPCs.
   After a successful acknowledgement, call the existing four-key
   `getReferralAmounts()` once if the snapshot is missing or incomplete, or
   if the returned rider base parses as zero and was not included in the
   submitted changes. Keep the direct path for a complete positive snapshot
   and for an explicitly saved zero. Preserve zero for the other three
   keys. Use the existing parser and defaults. Do not synthesize a config row.
3. Wrap only a failed read following an acknowledged save in a distinct
   application error code. Keep RPC errors, including transport errors without
   acknowledgement, on their current path. Never infer success from a timeout.
4. Handle the distinct code in the card. Clear the stale draft and saved
   snapshot, show that the amounts were saved but cannot be displayed yet,
   and offer only the existing read action. Keep this distinction across
   repeated read failures. Guard re-entry while saving or reloading. A late
   read must not overwrite an edit after recovery. Install a fresh baseline
   and clean draft together on success. Keep read-only users read-only and
   disable Save until a subsequent actual change. Add the new message to
   `packages/i18n/src/locales/{es,en,pt}/admin.json`.
5. Check the real panel with approved test fixtures and the intended roles.
   No live write is needed for the automated evidence. Check the final diff
   and obtain independent code review separately.

## Risks and limits

The extra GET may reflect a later authorized edit. Showing the current
snapshot is intentional. A stale form could otherwise invite an operator
to overwrite another person's newer setting by repeating a successful edit.
Rejecting unauthorized writes remains a server responsibility. Retain checks
for forbidden, invalid input, failed reads, zero overrides and repeated taps.
No schema or RPC change, payment operation, driver inheritance adjustment,
mobile change or historical migration edit. This does not cover TG-191's
separate rider-facing promises. Revisit the extra read if the server later
provides an unambiguous missing-key contract.

## Verification commands for the reviewer

Run on the unmodified base with workspace dependencies installed.

```sh
sed -n '159,208p' supabase/migrations/00666_marketing_autonomy_driver_signup_bonus.sql
sed -n '75,125p;278,333p' packages/api/src/services/referral.service.ts
sed -n '61,154p;226,247p' apps/admin/src/components/referrals/ReferralAmountsCard.tsx
git grep -n 'setReferralAmounts(' -- apps packages/api/src
pnpm --filter @tricigo/api exec vitest run referral-amounts.test
pnpm --filter @tricigo/admin exec vitest run referralAmounts.screen
node scripts/check-i18n-parity.mjs
```

## Plan review

Work ID `tg190-amounts-plan`. Pending independent review for money. The
prospective service, card and route all map to money. The documentation
diff alone maps to no area. The personal runner is unavailable here.
No verdict has been issued. Verify whether the proposed read condition
covers all supported replies and whether a post-save read failure has
a sufficiently distinct UI state before implementing.
