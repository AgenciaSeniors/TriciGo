# TG-13 item 3 — Managing saved places on the rider profile

Exercise the real saved places screen, address picker and customer service with
synthetic data in the screen harness. The existing TG-105 tests cover address
cleanup and the delete prompt. These checks follow the user through each write.

1. Enter through the empty Home and Work shortcuts. Require an address, choose a
   synthetic recent place and check the slot, label, coordinates and trimmed notes
   in the profile PATCH. Verify that the original row survives.
2. Edit a second row, cancel and reopen it, then verify that clearing the notes
   preserves its location. Check that a failed write retains the draft for retry.
3. Cancel deletion, confirm it, and check the remaining list, feedback and exact
   target. Reject a deletion separately and retry a failed list read.
4. Prove the tests catch regressions in a disposable copy. Run the unmodified
   rider suite, types, lint, i18n and area classification. Record any existing
   bug separately from passing coverage.

Only the plan and screen tests change. The screen and customer service are in
the access area. These offline checks cannot verify server policies, native map
interaction, persistence on a real account or the appearance on a device.

## Reproduction for TG-175 — editing a legacy place clears its shortcut

Append the snippet below to a disposable copy of
`apps/client/src/screens/__tests__/savedLocationsManage.screen.test.tsx` and
run `pnpm --filter @tricigo/client exec vitest run savedLocationsManage.screen --maxWorkers=2`.
It runs the real search panel before editing and after loading the exact places
sent in the PATCH. Only the note changes in the editor.

Both legacy cases failed on two runs of the original client. The controls with
an explicit kind passed on both runs. The address is still listed, but search
now offers “Agregar Casa” or “Agregar Trabajo”. At
`apps/client/app/profile/saved-locations.tsx:182` the editor initializes a
missing kind to `other`, which is saved at lines 118 and 129.
`packages/utils/src/savedPlaces.ts:20–26` recognizes a legacy label only in the
absence of an explicit kind. A fix needs to distinguish an intentional
`other` from a legacy row and retain the first-match behavior on duplicates.

```tsx
import { AddressSearchInput } from '@/components/AddressSearchInput';

it.each([home, work].flatMap(place => [true, false].map(legacy => ({ place, legacy }))))(
  'preserves the $place.kind shortcut when changing only details, legacy=$legacy',
  async ({ place, legacy }) => {
    const saved = { ...place };
    if (legacy) delete saved.kind;
    const add = tr(place === home ? 'ride.add_home' : 'ride.add_work', { ns: 'rider' });
    const before = await renderScreen(AddressSearchInput, { autoExpand: true, savedLocations: [saved], onSelect: vi.fn() });
    expect(screenText()).toContain(saved.address);
    expect(screenText()).not.toContain(add);
    await before.unmount();
    serve([saved]);
    const editor = await renderScreen(SavedLocationsScreen);
    await waitFor(() => getByText(saved.address));
    await press(getButton(tr('profile.edit_location')));
    await typeInto(details(), 'Nueva entrada');
    await press(save());
    await expectSuccess('profile.location_saved');
    await editor.unmount();
    const body = backend.requests.find(req => req.method === 'PATCH')!.body as { saved_locations: SavedLocation[] };
    expect(body.saved_locations[0]?.details).toBe('Nueva entrada');
    await renderScreen(AddressSearchInput, { autoExpand: true, savedLocations: body.saved_locations, onSelect: vi.fn() });
    expect(screenText()).toContain(saved.address);
    expect(screenText()).not.toContain(add);
  },
);
```

## Reproduction for TG-176 — the address picker links to its own editor

In a separate copy of the test file, append this probe and run the same command.
With Work already saved and the Home editor open, focusing the address field
offered “Agregar Trabajo”. Pressing it called the router once with
`/profile/saved-locations?kind=work`. The harness records the requested route.
The effect of that request on a native navigation stack needs a device check.

`apps/client/src/components/AddressSearchInput.tsx:113–130` describes the
exception for this editor, but the prop defaults to true and the list defaults
to empty. The call in `apps/client/app/profile/saved-locations.tsx:349–355`
omits both props. The empty shortcut in the picker requests another editor.

```tsx
import { router } from '@tricigo/screen-test/expo-router';

it('does not link to the saved-locations screen inside its own address picker', async () => {
  serve([work]);
  setSearchParams({ kind: 'home' });
  await renderScreen(SavedLocationsScreen);
  await waitFor(() => getByText(work.address));
  await typeInto(details(), 'Portón azul');
  await act(async () => getField(tr('profile.location_address_placeholder')).focus());
  const links = queryAllButtons(tr('ride.add_work', { ns: 'rider' }));
  if (links[0]) await press(links[0]);
  expect(router.push).not.toHaveBeenCalled();
  expect(links).toHaveLength(0);
});
```

## Verification

Run `pnpm --filter @tricigo/client exec vitest run savedLocationsManage.screen savedLocationsClean.screen addressSearchClean.screen --maxWorkers=2`.
All 25 cases passed with the unchanged client. In a disposable copy, saving
every place as `other`, deleting the first row unconditionally and disabling
the read retry caused all seven new tests to fail. The reproduction probes
above are separate from the passing suite.
