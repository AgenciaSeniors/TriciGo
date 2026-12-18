# TG-211 · Reach Save in the trusted contact sheet

## Finding

[Issue](https://edua56621636.atlassian.net/browse/TG-211) from the small
window check in [TG-116](2026-12-18-tg116-trusted-contact-copy.md).
Linux, Chromium 156 offline, 2026-12-18 12:58 UTC. The two React Native
Web forms can put Save entirely below the viewport. This happened on
master f2cdfe01 and with the locale changes from 81ac12ef. The additional
line in the latter shifts the action another 16 CSS pixels at 360 × 720.

Both apps put the inputs, switches and Save directly inside BottomSheet.
Its inner View caps height at 88% and does not provide a scroll container.
The sheet lives in a modal, outside the profile's scroll view.

![Driver form in a simulated 360 by 720 viewport after attempting to scroll](2026-12-18-tg211-contact-sheet.png)

## Reproduction

- Render each app's actual AddContactSheet with its shared UI components
  and the common catalog. Use a fresh React Native Web root, the
  NativeWind web runtime and Tailwind CSS compiled from that app's
  global.css. Use zero safe area insets, no keyboard and inert callbacks.
  No service connection, saving, delivery or real contact.
- Fill the two required inputs with a fixture name and a dummy digit
  string. Only the enabled state is relevant. Blur the input, try to
  scroll down and measure the outer Save button, not just its text.
- At width 360 check each app in Spanish, English and Portuguese with
  light and dark themes. Repeat the same cases on the original and
  proposed catalogs. Both versions had zero scrollable ancestors in
  the failing views. The numbers are browser results, not native layout
  predictions. Confirm separately on Android and iOS.

| Height | Original top in es/en, pt | Proposed top in es/en, pt | Button visible in each version |
| --- | --- | --- | --- |
| 640 | 737, 761 | 753, 777 | 0 of 12 |
| 720 | 746, 770 | 762, 786 | 0 of 12 |
| 800 | 756, 780 | 772, 796 | 12 partially |
| 900 | 812, 812 | 812, 812 | 12 fully |

At height 900, Save ended at 872. The web profile has a separate form.
With local Montserrat, its help text fit at 320, 360 and 390 CSS pixels
in each theme and locale with 0, 1 or 5 fictional contacts. All 54 cases
fit horizontally. Opening and cancelling worked in all 36 cases below
the limit. At 360 the paragraph occupied 10 lines in Spanish and
English and 11 in Portuguese. This check injected session and contact
fixtures and mounted just the web page component.

## Verification commands for the reviewer

Run these commands in a disposable checkout with workspace dependencies.

```sh
for app in client driver
do
  pnpm --filter "@tricigo/$app" exec vitest run --project screens contactPhone.screen
done
```

On f2cdfe01 with the proposed catalog, six client and three driver
checks passed. For a structural probe, copy each app's
`src/screens/__tests__/contactPhone.screen.test.tsx` beside itself as
`contactScrollProbe.screen.test.tsx` and append the following block.
Run the same commands with `contactScrollProbe.screen -t 'last action'`.
The assertion failed for both apps. jsdom checks only the presence
of a vertical scroll container. Use a rendering browser to measure
reachability and preserve the 900-pixel control.

```tsx
it('keeps the last action in a vertically scrollable contact form', async () => {
  await renderScreen(AddContactSheet, {
    visible: true, onClose: vi.fn(), userId: ID, onAdded: vi.fn(),
  });
  const save = await waitFor(() => getButton(tr('save')));
  let parent = save.parentElement;
  while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) {
    parent = parent.parentElement;
  }
  expect(parent).not.toBeNull();
});
```

## Proposed implementation after independent access review

1. Test the scroll path in both contactPhone suites. Include an empty
   form, the driver's disabled reason, both populated fields and a
   switch change. Keep the existing mocked service assertions intact.
2. In the client and driver versions of `src/components/AddContactSheet.tsx`,
   wrap only the form content and its actions in a vertical ScrollView
   that can shrink inside the height cap. Keep taps on controls while
   the keyboard is open. Preserve the shared sheet handle, safe-area
   spacing, close behavior and disabled reasons. A shared BottomSheet
   change risks altering unrelated dialogs and nested lists.
3. Keep phone validation, translation content, recipients, consent
   defaults and trustedContactService calls unchanged. No permission
   or schema change. Both files call that service, so the access
   checklist applies before implementation and again for code review.
4. Repeat all viewport cases, verify that the complete button can be
   reached by scrolling and that a small form has no extra blank space.
   On Android and iOS check with the keyboard open and closed, increased
   text size and bottom insets. Verify focus, dismiss, back and cancel.
   Do not send an alert or use real contacts.

## Plan review

Independent review by Claude Code, 2026-12-18, against origin/master.

**Premises checked.**

- Both `AddContactSheet` files put the title, four inputs, two switches
  and Save straight inside `BottomSheet`. Confirmed.
- `packages/ui/src/BottomSheet.tsx` (not `components/BottomSheet.tsx`)
  caps the content View at `maxHeight: '88%'`, adds the handle and the
  bottom safe area padding, and has no scroll container. Confirmed.
- Only the driver passes `disabledReason` to Save; the client does not.
  The tests ask for the reason only in the driver suite.
- The structural probe fails on the base for both apps: no ancestor of
  Save has `overflow-y` auto or scroll. Confirmed (see the PR body).

**What I adapted, and why.**

1. The tests check more than the probe: every control (title, the two
   required inputs, both switches, Save and, in the driver, the disabled
   reason text) has the same vertical scroll ancestor, that ancestor is
   inside the modal, and its computed `flex-grow` is `0`. The last check
   is the "no extra blank space" requirement: a React Native ScrollView
   grows by default, which would stretch a short form to the 88 % cap.
2. The ScrollView has `style={{ flexGrow: 0, flexShrink: 1 }}`: its own
   height when the form fits, the remaining space under the cap when it
   does not. React Native Web views already have `min-height: 0`, so the
   shrink works there too.
3. The scroll indicator stays visible (default): in a short window it is
   the only hint that the form continues below.
4. `BottomSheet` in packages/ui is unchanged, as the plan says. It is
   used by many dialogs, some with their own lists.
5. Browser measurement: instead of a separate React Native Web harness
   per case, one Vite build per app and version renders the real
   component with the real NativeWind web runtime and the app's Tailwind
   config (outside the repository, in a scratch folder), and Playwright
   with Chromium scrolls with the mouse wheel over the sheet. The
   initial Save positions match the plan's table, which validates the
   harness. Native Android and iOS checks (keyboard open, larger text,
   bottom insets) are still to be done on a device.
