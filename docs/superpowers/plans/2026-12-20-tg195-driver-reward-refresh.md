# TG-195 · Driver referral amounts after focus recovery

## Plan for independent review

Use the focus recovery delivered in [#1938](https://github.com/AgenciaSeniors/TriciGo/pull/1938)
to exercise the same mounted driver screen across two different reads.
[The initial TG-12 check](2026-12-18-tg12-driver-referrals.md) covers a fresh
mount. This check isolates the transition after a successful first read.
Keep the real screen and services over synthetic HTTP. Never share, apply
a code, touch a live account or infer payout behavior from rendered text.
Compare with master to separate lack of refresh from stale values after
a confirmed read. Leave the other branch and test files untouched.

## Evidence and dependency

Baseline `757db753` passes the five existing driver referral tests. All
seven new cases stop at the missing second read. In a disposable copy
with the nine changed files from `179220dcc4ce0068eb0aab3e822530fd973befe3`
(#1938), all seven existing driver referral tests pass and all seven
probes reach the second code. One amount control passes and six expectations
fail. The synthetic code change proves the second read was applied. It
does not imply real referral codes should change on focus.

First render shows 720 for a passenger invitation, 950 for a driver
invitation and 125 for welcome. Values below identify visible TriciCoin
amounts, independent of ordering. Each row starts from a fresh mount.

| Second read | Visible | Expected positive amounts |
| --- | --- | --- |
| All three positive, no driver welcome override | 810, 990, 160 | 810, 990, 160 |
| All disabled | 720, 950, 125 | None |
| Driver invitation inherits the new base | 810, 950, 160 | 810, 160 |
| Welcome disabled | 810, 990, 125 | 810, 990 |
| Driver welcome 325, general 160 | 810, 990, 160 | 810, 990, 325 |
| Only driver invitation enabled | 720, 990, 125 | 990 |
| Base read returns 503, driver reward confirmed | 720, 990, 160 | 990, 160 |

The fixture checks that sharing stays enabled for a confirmed code. It
does not press Share. No real financial operation is part of this test.

## Proposed change after approval

1. Coordinate with #1938 before editing `apps/driver/app/profile/referral.tsx`.
   Preserve its latest-request guard, independently confirmed code and
   application eligibility. Use a single snapshot for the four amounts,
   replacing it on the winning read even for explicit numeric or string
   zero. A previous amount must never stand in for an unavailable value.
2. Read `referral_welcome_bonus_driver_cup` alongside the three existing
   keys using the existing wallet reader. Follow migration 00615 for a
   positive driver override and inheritance on zero. Distinguish a failed
   read from a confirmed zero. Hide unconfirmed promises. Keep the general
   and driver invitation amounts independent. Do not expose a welcome
   promise when there is no eligible reward or a code was already applied.
   A missing configuration row needs separate consideration from the
   server's default. Never present a guessed 500 during a pending read.
3. Check that each label describes the right recipient. Preserve the
   one-amount copy when the driver inherits the base. Use localized copy
   for a driver-only incentive in all three supported languages. Keep the
   driver invite, driver welcome and passenger welcome concepts distinct.
   Avoid changing shared rider strings or payout rules.
4. Move the probes to the driver suite with the fix. Add explicit checks
   for a delayed old response, failure of each individual key, an applied
   code, and a second positive refresh after a zero. Repeat on Android and
   iOS with test data, without starting a real invitation.

## Plan review

Work ID `tg195-driver-reward-refresh-plan`. Pending **money** plan review
of the driver screen and its imported referral and wallet services. The
runner is unavailable. Recheck the combined tree with #1938 and obtain
independent review before implementing. No service or UI change here.

## Verification commands for the reviewer

Use a disposable checkout with dependencies and the plan available. Run on
the baseline first. To compare the candidate, overlay only the changed
files from #1938 onto another disposable baseline, or use its integrated
successor and record that SHA. Save the code below as
`apps/driver/src/screens/__tests__/tg195FreshAmounts.screen.test.tsx`.

```sh
pnpm --filter @tricigo/driver exec vitest run --maxWorkers=1 driverReferrals.screen
pnpm --filter @tricigo/driver exec vitest run --maxWorkers=1 tg195FreshAmounts --reporter=verbose
```

```tsx
import { act } from 'react';
import { expect, it } from 'vitest';
import { flush, getButton, isDisabled, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import DriverReferralScreen from '../../../app/profile/referral';

const keys = ['referral_bonus_cup', 'referral_bonus_driver_cup', 'referral_welcome_bonus_cup', 'referral_welcome_bonus_driver_cup'];
const cases = [
  ['new positive amounts', [810, 990, 160, 0], [810, 990, 160]],
  ['all off', [0, 0, 0, 0], []],
  ['driver inherits the new base', [810, 0, 160, 0], [810, 160]],
  ['welcome turned off', [810, 990, 0, 0], [810, 990]],
  ['driver welcome overrides general', [810, 990, 160, 325], [810, 990, 325]],
  ['driver invitation only', [0, 990, 0, 0], [990]],
  ['general base unavailable', [null, 990, 160, 0], [990, 160]],
] as const;

for (const [name, next, amounts] of cases) {
  it(name, async () => {
    const driver = { id: '11111111-1111-4111-8111-111111111195', role: 'driver' };
    const backend = installFakeSupabase();
    await backend.signIn(driver);
    useAuthStore.setState({ user: driver as User });
    let refreshed = false;
    backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json(refreshed ? 'SECOND' : 'FIRST'));
    backend.onPath('/rest/v1/referrals', () => json([]));
    backend.onPath('/rest/v1/platform_config', req => {
      const key = new URLSearchParams(req.path.split('?')[1]).get('key')?.replace(/^eq\./, '');
      const i = keys.indexOf(key ?? '');
      const value = (refreshed ? next : [720, 950, 125, 0])[i];
      if (value === null) return json({ message: 'Unavailable' }, { status: 503 });
      return restRowsResponse(req, i === -1 ? [] : [{ key, value }]);
    });
    await renderScreen(DriverReferralScreen);
    expect(screenText()).toContain('FIRST');
    for (const n of [720, 950, 125]) expect(screenText()).toContain(n + ' TriciCoin');
    refreshed = true;
    await act(async () => { refocusScreens(); });
    await flush();
    expect(screenText()).toContain('SECOND');
    expect(isDisabled(getButton(tr('profile.referral_share', { ns: 'common' })))).toBe(false);
    const visible = [500, 720, 950, 125, 810, 990, 160, 325]
      .filter(n => screenText().includes(n + ' TriciCoin'));
    expect(visible).toEqual(amounts);
  });
}
```
