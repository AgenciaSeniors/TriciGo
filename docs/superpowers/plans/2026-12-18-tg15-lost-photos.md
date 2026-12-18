# [TG-201](https://edua56621636.atlassian.net/browse/TG-201) · Open lost items without a photo list

TG-15, item 7. The list on `/lost-found` loads but selecting an item with
`photo_urls: null` throws while rendering its detail. Reproduced on Linux
with synthetic HTTP and jsdom on 7a138576, 2026-12-18 at 11:21 UTC.
[Vitest output before and after a local experiment](2026-12-18-tg15-lost-photos.png).
The screenshot captures test output. No authenticated browser round yet.

## Why

The column in migration 00041 allows null. The default empty array covers
an omitted field. The current report service supplies an array, and the
frequency of null in stored reports is unknown. The panel projection in
00663 and the full read both return the field. ItemDetail reads its length
without handling null.

## Verification commands for the reviewer

Run from a disposable checkout with the workspace dependencies installed.
The current suite should pass. The second run reuses the same role tests
and changes only the photo field of the synthetic HTTP row. Keep the copy
out of the commit.

```sh
pnpm --filter @tricigo/admin exec vitest run supportRoles.screen -t '/lost-found'
tests=apps/admin/src/screens/__tests__
sed 's/photo_urls: \[\]/photo_urls: null/' "$tests/supportRoles.screen.test.tsx" > "$tests/nullPhotos201.screen.test.tsx"
pnpm --filter @tricigo/admin exec vitest run nullPhotos201.screen -t '/lost-found'
```

Before the fix, admin, super_admin, operator and marketing each fail with
`Cannot read properties of null (reading 'length')`. The reduced response
uses panel_lost_items. Other roles read lost_items. Do not use real cases.

## Implementation after plan review

1. Extend `apps/admin/src/screens/__tests__/supportRoles.screen.test.tsx`.
   Let openItem accept a nullable list with an empty array default.
   Pass null for each role. Select the report, verify the driver response
   section appears without photo links and assert zero writes. With two
   local paths, compare the link destinations in order.
2. In `packages/types/src/lost-item.ts`, reflect that the read field can
   be null. In `apps/admin/src/app/lost-found/page.tsx`, use one local
   empty-array fallback for both the length check and mapping. Leave
   the stored value, services, columns, notes, return fee and actions alone.
3. Run the full admin suite, type checks, lint and review checks. Verify
   that the detail remains readable without granting new capabilities,
   that marketing still has no case actions, and that the full detail
   preserves any existing return fee and all valid photos. Recheck in
   a browser with controlled QA records for each role.

## Plan review

Pending independent money and access review, work ID
`tg-201-lost-photo-plan`. The page calls caseOpsService. Area detection
on a local prototype found this requirement after the initial test run.
That prototype remains separate from this documentation branch. Its nine
focused checks and 837 panel tests passed. Those results do not constitute
approval. Obtain the plan verdict before continuing implementation, then
review the final code separately.
