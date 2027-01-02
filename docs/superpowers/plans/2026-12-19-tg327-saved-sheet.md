# TG-327 | Reaching the saved place notes and actions

[Issue](https://edua56621636.atlassian.net/browse/TG-327) · Rider 1.8.1
at `29fcd6c8`. Plan for the saved place editor only, pending access review.

1. Render Add and Edit against synthetic data, then inspect the keyboard
   behavior, field and action ancestors with the keyboard open.
2. Compare an unresized Android modal with a shortened modal and an iOS
   control. Identify which form content can scroll within the height cap.
3. Extend the acceptance cases for the common sheet proposal. Leave all
   route and component changes for independent review.

## Scope relative to TG-311

The [TG-311 plan](2026-12-18-tg84-address-keyboard.md) proposes an opt-in
for AddressDetailsSheet alone. This editor mounts BottomSheet directly at
`apps/client/app/profile/saved-locations.tsx:306`. It has no booking tab
spacer. Its address search results scroll inside AddressSearchInput. That
scroll view cannot move the sibling note field or the Save row. A keyboard
offset alone would still leave a tall editor without a scroll path.

Keep #1713's booking sheet, #1609's header work and #1615's place selection
unchanged. The scope excludes address search policies, map data, account
state, customer writes, translation changes and the other TG-327 forms.

## Baseline evidence and reproduction

A temporary screen probe used the savedLocationsManage fixture with two
synthetic rows and fake customer profile responses. Mount the real route,
open Edit on the second row, and repeat from a fresh mount using Add.
Focus the driver details field, enter a two-line note, fire
`keyboardDidShow`, then hide the keyboard. Capture KeyboardAvoidingView
props and mark ScrollView hosts while forwarding their original children.
Inspect the note and Save ancestors in the modal portal, outside the list.

| Case, repeated for Add and Edit | Observation | Probe |
| --- | --- | --- |
| Android, simulated 360 × 800, keyboard top 500 | No avoiding behavior, no scrolling ancestor, bottom padding 28 before and after | 2 failed |
| Android, simulated 800 × 360, assume root shortened to 180 | Sheet cap 158.4, minimum required space already 176, no scrolling ancestor | 2 failed |
| iOS, same portrait event | Keyboard avoidance requests padding | 2 passed |

The percentages and minimum sizes come from the mounted route. The window
sizes are synthetic inputs. The short case applies the observed 88% cap to
an assumed 180 dp root. The three 40 dp kind buttons occupy **one** row.
Add that row, the 44 dp map control, the 64 dp note and the observed 28 dp
bottom padding. Even excluding the title, search, selected address and
action row, 40 + 44 + 64 + 28 = 176 dp. Under that assumption a full resize
cannot make all content fit. The jsdom probe cannot measure device bounds,
actual keyboard overlap or native focus behavior.

Save stayed disabled on a blank Add and enabled on Edit. The note survived
keyboard hide in all six cases and there were no writes. All 39 existing
controls passed. No real account or location was used.

## Acceptance after plan review

- Coordinate one common keyboard adjustment with TG-311. Use its measured
  remaining overlap only once. Enable this editor separately after checking
  that the common behavior leaves sufficient room for scrolling.
- Bound the whole editor to the available space. Allow scrolling the label,
  kind, address, map, note and actions together on short displays. A fixed
  footer must not consume the last reachable input area. Ensure the first
  tap on a suggestion or Save reaches it with the keyboard open. Check the
  nested results list separately from movement of the outer form.
- In a synthetic Edit, change only the second row's note. Verify one
  intended write on Save and none on cancellation. Repeat after returning
  from the map with and without confirming. Preserve the draft, address,
  kind and other saved row. Test a missing name and missing address on Add
  so validation remains reachable. Check a late keyboard event after close.
- On Android measure the root, keyboard top, caret and Save bounds together
  with no, partial and full window resize. Rotate with the keyboard open,
  expand the font and test Back twice. Verify the focused line is visible
  and Save can be reached without dismissing the keyboard. Repeat on iOS,
  checking for double insets. Capture results on devices with test data.

## Verification commands for the reviewer

Run on a full checkout with dependencies. These commands inspect the
contract and run the existing controls. The temporary probe is described
above and is not part of the committed suite.

```sh
git grep -nE 'BottomSheet|minHeight|location_details|handleSave' -- apps/client/app/profile/saved-locations.tsx
git grep -nE 'behavior=|maxHeight|onRequestClose' -- packages/ui/src/BottomSheet.tsx
git grep -n '<ScrollView' -- apps/client/src/components/AddressSearchInput.tsx
printf '%s\n' apps/client/app/profile/saved-locations.tsx apps/client/src/stores/auth.store.ts packages/api/src/services/customer.service.ts packages/ui/src/BottomSheet.tsx | node scripts/review-areas.mjs --stdin
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 savedLocationsManage savedLocationsClean addressDetailsSheet keyboardField sharedControlsAccessibility
```

## Plan review

Work ID `tg-327-saved-sheet-plan-c21`. Access review is required because
the route uses customerService and the auth store. Review the route and
shared UI plan before implementation. The opposite-model runner was
unavailable. No verdict or code changes. Recheck concurrent work on
#1615 and TG-311 before claiming any implementation.
