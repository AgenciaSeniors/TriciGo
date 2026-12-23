# TG-15 · Unmatched requests

[Reservation 12141](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12141) covers read-only screen checks of `/missed-rides` at `fa0d993e`. Use the real page and services with the screen harness. Simulate roles in the panel provider. Accept only the two read RPCs through intercepted HTTP. Use fictional data, never press a contact action and never open WhatsApp. These checks do not exercise middleware, live policies, real grants or a device.

1. Check access routing and the pending and contacted lists for operator, admin and super admin, including contact eligibility and previous coupon status. Marketing cannot open this route.
2. Follow the actual day filters through the API. Check empty responses and retries after an unavailable read, with a separate control for a successful null coupon.
3. Return older list and coupon replies after a newer selection. Compare an old success and an old refusal. Check the initial failure and refresh failure separately for misleading coupon status.
4. Run mutations in an isolated copy, followed by the untouched base and branch with one worker. Run types, lint, translations and review checks. Keep genuine failures separate from the passing suite and document a reviewed follow-up.

The page and imported code include access, dispatch and money paths. Their checklists were read alongside the general checklist. The new test and evidence match no sensitive area. The cross-review runner is unavailable. Leave all application and service changes out of this branch.

## Verification

Eight screen checks failed on a disposable copy after changing the all-time request to 30 days, allowing unconfirmed phones, dropping the retry and removing both guards against late responses. All eight passed on an untouched copy of `fa0d993e` with just the test added, then on the branch. Run `pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 missedRideReads.screen`.

The only accepted requests are POST reads of `admin_missed_riders` and `admin_missed_ride_coupon`. The fixtures cover 30 days, 90 days and an unbounded request, both tabs, an unconfirmed phone, a return to riding, a previously granted coupon, retrying a missing RPC and delayed replies. The marketing check is limited to route policy.

## TG-259

[Open finding, medium severity](https://edua56621636.atlassian.net/browse/TG-259). On Linux at 20:23 UTC on 2026-12-18, the following cases reproduced in the real screen under jsdom with HTTP intercepted at `fa0d993e`. The list returned a valid response for each case. Change only the coupon response.

| Coupon response | Expected card | Observed for operator, admin and super admin |
| --- | --- | --- |
| Initial 404 with PGRST202 | Unavailable | Says no active coupon exists and offers creation |
| Initially QA-CURRENT at 12%, then 404 after switching to 90 days | Unavailable | Still advertises QA-CURRENT and 12% |
| Initially QA-CURRENT, then an explicit successful null | No active coupon | No active coupon |

The table already reports both errors. Retrying a failed read refreshes both sources. No contact, user message or coupon issuance was attempted.

![Synthetic operator screen excerpts with an incorrect coupon status alongside the load error](2026-12-18-tg15-missed-reads.png)

Chromium rendered the captured coupon and error regions offline. This is test evidence, not an authenticated browser round.

### Proposed correction for independent review

In `apps/admin/src/app/missed-rides/page.tsx`, the coupon state starts at null. The paired read at lines 49–68 sets it only on success. The card around lines 264–298 interprets null as a confirmed absence even on the error path. On refresh failure the previous object survives.

Track loading, unavailable, confirmed absence and active coupon separately. Hide the creation link and discount while the current coupon is unknown. Keep the latest-request guard for successes and errors. Verify both failures, a successful null and a successful retry with a different coupon for every allowed role. Do not change how the server grants coupons.

### Reproduction

In a disposable copy of this branch append the following cases to `apps/admin/src/screens/__tests__/missedRideReads.screen.test.tsx` and rerun the focused command above. The first two cases each failed for three simulated roles. All three null controls and the eight committed checks passed. The six assertions and the null controls are now part of the suite (see "Correction").

```tsx
it.each(roles)('%s does not report no coupon when the first read fails', async role => {
  backend.onPath(current, missing);
  await open(role);
  expect(screenText()).toContain(unavailable);
  expect(screenText()).not.toContain(label('coupon_none'));
});

it.each(roles)('%s does not advertise the previous coupon after a failed refresh', async role => {
  await open(role);
  expect(screenText()).toContain(coupon.code);
  backend.onPath(current, missing);
  await days('90');
  expect(screenText()).toContain(unavailable);
  expect(screenText()).not.toContain(coupon.code);
});

it.each(roles)('%s sees an actual empty coupon after a successful refresh', async role => {
  await open(role);
  backend.onPath(current, () => json(null));
  await days('90');
  expect(screenText()).not.toContain(unavailable);
  expect(screenText()).not.toContain(coupon.code);
  expect(screenText()).toContain(label('coupon_none'));
});
```

### Correction

`apps/admin/src/app/missed-rides/page.tsx` now keeps the coupon read in its own state: `loading`, `unavailable`, `none` (only after a successful empty answer) and `present`. Both reads run with `Promise.allSettled`, so the card learns its own result even when the list fails, and the table still reports a failure of either read as before. A non silent reload sets the card back to `loading`, so a failed refresh never keeps the previous coupon. While the coupon is unknown the card hides the discount and the Promotions link and says the status could not be loaded, with its own reload button (`missed_rides.coupon_unavailable`, `coupon_retry`, `coupon_loading`, in es, en and pt). The latest request guard covers both outcomes. RPCs, service contracts, the contact action and the coupon grant are unchanged.

Regressions in `missedRideReads.screen.test.tsx`: the six plan assertions, the three null controls, a reload from the card that returns a different coupon (three roles) and a coupon that stays visible when only the list fails. With the page at `102c80a` 10 of 21 fail; with the correction all 21 pass, including the eight original checks.

