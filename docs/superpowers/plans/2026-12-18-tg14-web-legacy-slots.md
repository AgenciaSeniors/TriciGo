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
