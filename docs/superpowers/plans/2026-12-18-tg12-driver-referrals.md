# TG-12 item 13 — driver referrals

1. Exercise the actual driver screen and service reads with an isolated
   fake backend. Verify different passenger and driver rewards, the zero
   driver fallback, welcome note visibility and an already applied code.
2. Use the semantics of migrations 00483, 00615 and 00666. A zero driver
   value inherits the base. A positive driver welcome amount overrides
   the base. A zero base must not be replaced by a positive default.
3. Probe a return to the mounted screen after a temporary failure, then
   compare with a fresh mount. Keep failures reproducible separately
   from the passing controls. Verify the controls catch altered responses
   or display logic on a throwaway copy of master.
4. Record observed defects and run driver tests, lint, types and the PR
   gate. No live queries, shares, referral applications, actual earnings,
   device claims or changes to payment code.

## Reproduction for TG-195 and TG-196

In an isolated copy of master 97b084b7 with dependencies installed,
copy the new file `apps/driver/src/screens/__tests__/driverReferrals.screen.test.tsx`
from this branch to the same relative path. Append these probes to
that copy only. The first four cover the amounts (TG-195). The last
checks recovery without unmounting (TG-196).

```tsx
import { act } from 'react';
import { refocusScreens } from '@tricigo/screen-test/expo-router';

it.each([0, 125])('shows the driver welcome override instead of %i', async welcome => {
  await fixture({ welcome, driverWelcome: 325 });
  await renderScreen(DriverReferralScreen);
  expect(screenText()).toContain(code);
  expect(screenText()).toContain(label('welcome_bonus_note_driver', { bonus: '325 TriciCoin' }));
});

it.each([0, 950])('does not promise 500 when the base is zero and driver reward is %i', async driverReward => {
  await fixture({ base: 0, driverReward });
  await renderScreen(DriverReferralScreen);
  expect(screenText()).toContain(code);
  expect(screenText()).not.toContain('500 TriciCoin');
});

it('recovers the code on return after a failed request', async () => {
  const backend = await fixture({});
  backend.onPath(codePath, () => json({ message: 'Unavailable' }, { status: 503 }));
  const page = await renderScreen(DriverReferralScreen);
  expect(isDisabled(getButton(label('share')))).toBe(true);
  const before = backend.requests.filter(r => r.path.startsWith(codePath)).length;
  expect(before).toBeGreaterThan(0);
  backend.onPath(codePath, () => json(code));
  await act(async () => refocusScreens());
  const recovered = screenText().includes(code);
  const after = backend.requests.filter(r => r.path.startsWith(codePath)).length;
  await page.unmount();
  await renderScreen(DriverReferralScreen);
  expect(screenText()).toContain(code);
  expect({ recovered, retried: after > before }).toEqual({ recovered: true, retried: true });
});
```

Run `pnpm --filter @tricigo/driver exec vitest run driverReferrals.screen`.
On December 18, 2026, two runs gave five passing controls and the same
five failures. The driver-specific welcome value was ignored for both
base values. An explicit zero passenger reward showed 500 with and without
a separate driver reward. Refocus after a 503 left Share disabled with no
new code request. A fresh mount recovered the code from the same fixture.

The five committed controls also ran against four temporary mutations
of the driver screen, one at a time. Replacing the displayed driver amount
with the passenger amount failed the separate reward check. Showing the
split message for a zero override failed the fallback check. Reversing the
welcome condition failed both visibility checks. Ignoring a prior referral
failed the applied-state check.

No payment logic changed. Do not infer a payout or ledger entry from
the displayed amount. A follow-up touching the referral screen needs
the money review. Repeat on devices with controlled QA data and record
whether returning to the screen keeps it mounted.
