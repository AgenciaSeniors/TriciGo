# TG-13 item 6 — Trusted contact preferences and recovery

Exercise the rider's trusted contacts screen with the existing screen harness,
the real client and synthetic HTTP responses. This change is limited to tests
and notes. No notification, live account or external request is needed.

1. Show five contacts, cancel deletion and then confirm it. Check the selected
   row, the number of writes and the return of the add action. Reject a delete
   separately and verify the contact remains visible.
2. Toggle automatic sharing in both directions. Check the target, payload,
   other rows and visible state after a failed write.
3. Simulate a failed list read followed by manual retry. Compare that with
   returning to the screen after a successful background refresh. Record any
   difference as a separate finding, outside the green regression suite.
4. Run against deliberately broken behavior in a disposable copy, then against
   the original client. Run related screen tests, type checks, lint and the PR gate.

The production screen uses a service in the access area. Any fix to that screen
requires separate review. These tests cannot establish server permissions,
message delivery or behavior on a physical device.

## Results on 97b084b7

Run `pnpm --filter @tricigo/client exec vitest run trustedContacts.screen contactPhone.screen safetyContacts.screen --maxWorkers=2`.
All 16 passed. The seven added cases failed in a temporary copy with an unchanged
sharing flag in the PATCH, deletion targeting the first row, failure notices
marked as success, and reloads disabled on retry and focus. The original screen
passed all seven. No runtime file changed.

## TG-171 — A successful focus read leaves the previous error visible

The manual retry and the normal focus refresh both pass in isolation. To test
their interaction, append the following case to a disposable copy of
`apps/client/src/screens/__tests__/trustedContacts.screen.test.tsx`.
Run the same test command. This assertion failed twice on the original app.
The successful read returned one row but the screen still offered Retry.

```tsx
it('clears the error after a successful focus read', async () => {
  backend.onPath(path, failed);
  await renderScreen(TrustedContactsScreen);
  await waitFor(() => getButton(tr('retry')), 1200);
  let refetched = 0;
  backend.onPath(path, () => { refetched++; return json([contact(2, true)]); });
  await act(async () => { refocusScreens(); });
  await waitFor(() => expect(refetched).toBeGreaterThan(0), 1200);
  await waitFor(() => expect(screenText()).toContain('Contacto 2'), 1200);
});
```

A control checked that the first successful request after focus left Retry
visible, then pressed it. The second successful request returned the same data
and the switch appeared enabled. In `app/profile/trusted-contacts.tsx` a
successful `loadContacts` updates the rows, while only the retry handler clears
the earlier error. The error branch renders before the rows. Verify overlapping
reads and the foreground path before a fix. The driver app does not use this
focus hook on that screen and is outside this reproduction.
