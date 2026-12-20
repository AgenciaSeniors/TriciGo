# TG-417 — Remove obsolete guest validation in web booking

## Goal and observed behavior

A requester who switches back to riding alone should never have to correct a guest contact. A corrected field should no longer show the earlier validation warning. In the Spanish web booking screen the warning stays in the alert even after the guest fields disappear. This is distinct from the stored contact. In the control, switching to mixed payment and back to cash correctly clears the values.

At `f60c0ff7`, `apps/web/src/app/book/page.tsx` checks the guest contact in `handleRequest` and stores the translated message in the same `error` state as route, payment and service errors. Returning to self or losing eligibility clears the guest but does not retire that alert. Editing the field updates the contact but not the message. The effect that clears stale route errors responds to service and address changes, not to these actions. The issue can be reproduced without any ride submission.

## Proposed change after independent review

1. Turn the six failures below into passing regressions in `apps/web/src/screens/__tests__/bookRideRequested.screen.test.tsx`. Preserve the seventh case and the existing successful guest booking, delivery and scheduled booking coverage.
2. In `apps/web/src/app/book/page.tsx`, keep guest input validation distinct from unrelated errors. Track which guest field failed on submit. At render, show the warning only for the same still-invalid field of an eligible guest. Use the current translation. Retire that field issue once resolved, on returning to self, on loss of eligibility and on requester change. Do not make a previous alert reappear when the guest form is reopened. Leave a still-invalid field actionable. The next submit must still validate both fields.
3. Do not compare localized strings or clear a general route error on every keystroke. Preserve the priority and visibility of unrelated alerts. Do not change the contact validator, backend guest rules, fare, payload, scheduling, guest eligibility or request guards. No changes to other apps or notifications.
4. Test a still-invalid edit, changing language after a failed submit, re-entering guest mode with blank fields, and a different alert while the user edits a guest field. Verify an eligible guest after correction results in only one fake request. Verify self after correction cannot inherit the old guest. Recheck the actual browser keyboard and alert announcements separately with synthetic data.

## Verification commands for the reviewer

```sh
rg -n 'showGuestRideForm|setGuest|guestRideContactError|guest_ride.invalid_name|requestNotices' apps/web/src/app/book/page.tsx
cd apps/web
../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache bookRideRequested guestRideChoice bookWalletShort
```

All 17 existing checks in these three files passed. To reproduce the gap in a disposable checkout, copy `src/screens/__tests__/bookRideRequested.screen.test.tsx` to `guestResetProbe.screen.test.tsx` in the same directory. Insert the following inside the guest rides describe block immediately before `async function scheduleAfterEnteringGuest()`. These cases use that suite's synthetic rider and intercepted HTTP. They do not contact a real account or send notifications.

```tsx
  for (const field of ['name', 'phone'] as const) {
    it.each(['self', 'mixed', 'corrected'])('guest contact warning for ' + field + ' after %s', async mode => {
      flag(true);
      openBook('moto_standard');
      const request = await requestButton();
      await press(await waitFor(() => getButton(label('guest'))));
      await typeInto(getField(label('name')), field === 'name' ? ' ' : 'Mara Prueba');
      await typeInto(getField(label('phone')), field === 'phone' ? '123' : '+1 (202) 555-0100');
      await press(request);
      const warning = label('invalid_' + field);
      expect(screenText()).toContain(warning);
      if (mode === 'corrected') {
        await typeInto(getField(label(field)), field === 'name' ? 'Mara Prueba' : '+1 (202) 555-0100');
      } else {
        if (mode === 'self') {
          await press(getButton(label('self')));
        } else {
          await press(getButton('Pago mixto'));
          expect(screenText()).not.toContain(label('guest'));
          await press(getButton('Pagar en efectivo'));
        }
        expect(getButton(label('self')).getAttribute('aria-pressed')).toBe('true');
        expect(document.querySelectorAll('.guest-ride-form input')).toHaveLength(0);
      }
      expect(posts('/rest/v1/rides')).toHaveLength(0);
      expect(screenText()).not.toContain(warning);
    });
  }

  it('guest contact cleanup after returning from mixed payment', async () => {
    flag(true);
    openBook('moto_standard');
    await requestButton();
    await press(await waitFor(() => getButton(label('guest'))));
    await typeInto(getField(label('name')), 'Mara Prueba');
    await typeInto(getField(label('phone')), '+1 (202) 555-0100');
    await press(getButton('Pago mixto'));
    expect(screenText()).not.toContain(label('guest'));
    await press(getButton('Pagar en efectivo'));
    expect(getButton(label('self')).getAttribute('aria-pressed')).toBe('true');
    await press(getButton(label('guest')));
    expect(getField(label('phone')).value).toBe('');
    expect(getField(label('name')).value).toBe('');
    expect(posts('/rest/v1/rides')).toHaveLength(0);
  });
```

From `apps/web`, run the diagnostic and then discard the copy.

```sh
../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache guestResetProbe -t 'guest contact (warning|cleanup)'
```

| Field | Switch to self | Mixed then cash | Correct in place |
| --- | --- | --- | --- |
| Name | Warning remains | Warning remains | Warning remains |
| Phone | Warning remains | Warning remains | Warning remains |

Six failed assertions for obsolete warnings, one passing cleanup control, zero attempted ride inserts across those seven cases. The focus changes and the payment choice were simulated. No integrated browser or phone behavior has been verified here.

## Plan review

Work id `tg-417-web-guest-reset-c27-plan`. Pending. The booking route and its service imports require access, dispatch and money review. The opposite-model runner was unavailable before implementation. No round or approval was recorded. This proposal does not change the product.
