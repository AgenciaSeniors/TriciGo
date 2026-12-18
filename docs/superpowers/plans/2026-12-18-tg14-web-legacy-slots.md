# TG-14 · Check note-only edits on legacy web shortcuts

1. Seed the existing web screen test with synthetic places without a kind.
2. Edit only details and inspect the single profile patch. Resolve slots from
   the saved list. Compare with explicit slots and ordinary places.
3. Check the passenger helper from #1615 in isolation. Avoid duplicating it
   or changing the profile writer without the required access review.

## Reproduction for TG-242

Web, `/profile/saved-locations`, base `373eda8d`, 2026-12-18 16:29 UTC.
The test mounts the real editor with a fake profile endpoint and a stub
for the dynamic map. Start with the three explicit-kind controls in
`apps/web/src/screens/__tests__/savedLocations.screen.test.tsx`.
Insert these four rows at the beginning of the same `it.each` table.

```ts
    ['Casa', undefined, 'home'],
    ['Trabajo', undefined, 'work'],
    ['Home', undefined, 'home'],
    ['Work', undefined, 'work'],
```

Run the following from the repository root.

```sh
pnpm --filter @tricigo/web exec vitest run --maxWorkers=1 savedLocations.screen
```

Each legacy place occupies a fixed slot on read. Editing only the driver
note leaves the coordinates and address intact. The editor initializes
the selector to `other` for a missing kind. The single profile PATCH
carries that explicit value, so `resolveFixedPlaces` returns an empty
slot. All four legacy assertions failed and the other six passed.

![Selected Vitest output, omitting address and coordinate fields](2026-12-18-tg14-web-legacy-slots.png)

## Controls and next step

- The committed table protects explicit home and work choices and a
  place explicitly set to other despite the name Casa. Dropping the kind
  in the fake PATCH handler made all three controls fail. Restoring the
  handler gave 12/12 across the three saved location suites.
- In a disposable test only, take the original array and overwrite the
  kind of the returned row with the result of the following expression
  using the helpers in #1615 (`a5491619`). All 10 cases passed in the
  screen file with that substitution.

```ts
kindAfterEdit(original[index], heldFixedSlot(original, index), null, row.label)
```

This isolates the missing conversion. The actual editor still sends the
wrong kind. Once the helpers are available, use the held slot for the
initial chip, track explicit chip changes separately, and reset that
choice between edits. Keep the original order and cover duplicates,
renames and intentional changes before shipping. The profile writer
requires access review. Leave the passenger implementation to #1615.
Check the web flow after reload in the four browsers from TG-14.

## TG-242 implementation plan for access review

**Goal.** Preserve the shortcut a place held before a note-only edit,
including when the list contains duplicates or a translated label. Keep
the user's explicit choice when they change the chip.

**Dependency.** Reuse the two exported helpers in #1615, last checked at
`a5491619`. The current web branch cannot import them until they are
available on its base. Confirm their behaviour and exports again at
implementation time. Do not introduce a second label matcher.

### Changes and checks

1. In `apps/web/src/app/profile/saved-locations/page.tsx`, keep the
   chosen type separate from the displayed chip. In `handleEdit`, reset
   the explicit choice and show the held slot from the full ordered list,
   or the explicit kind if one exists. Use the original index, since labels
   need not be unique. An untyped duplicate without a slot displays Other.
2. Record a chip press even if the chip appears selected. In `handleSave`,
   compute the stored kind for an edit from the original row, its held slot,
   the explicit choice or null, and the trimmed new label. With an absent
   result, omit the optional kind. An unchanged legacy duplicate must stay
   untyped. Renaming it to Oficina cannot grant it the Work shortcut.
3. Clear the edit choice on add, cancel and successful save. Preserve the
   draft on failure. Keep the old add flow, point validation, address lookup
   generation check and note trimming. Never substitute the current map
   selection for the index being edited.
4. Promote the four failing rows above into the screen test. Also check
   duplicate Casa entries, a rename to Oficina, explicit Other, deliberate
   chip changes, cancelling and opening a different row, and 503 followed
   by retry. Inspect the outgoing payload before reloading it. Verify the
   actual shortcut after reopening the saved list.

### Access boundary and rollback

Keep the existing authenticated profile lookup and the profile ID it
returns. Never take the owner or profile ID from a query parameter or
form field. Check that no write occurs without the current profile and
that a successful edit sends one PATCH to the same profile, preserving
all other rows, order and unrelated fields. The fake backend checks the
request shape only. It cannot prove database isolation. No service,
policy, schema, cross-account lookup or migration is proposed. Keep all
test addresses synthetic. Reject the change if it needs a broader write.

If an explicit choice or duplicate regresses, revert the editor change
and retain the regression tests for review. A rollback cannot reconstruct
an earlier kind already saved as other. Do not relabel historical rows
automatically.

## Verification commands for the reviewer

Run in the web branch from the repository root. The screen controls run
before #1615 lands. The second command should identify the access checklist.

```sh
pnpm --filter @tricigo/web exec vitest run --maxWorkers=1 savedLocations
printf '%s\\0' apps/web/src/app/profile/saved-locations/page.tsx | node scripts/review-areas.mjs --stdin
pnpm --filter @tricigo/web check-types
pnpm --filter @tricigo/web lint
```

For the negative control use the four extra rows above. Review the eventual
profile writer separately. The present PR changes tests and documentation
only.
