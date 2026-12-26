# TG-18 item 12 — Driver count and help during web search

## Goal and boundaries

Match the native rider's search status and help eligibility on `/track/[id]`. A driver
with a pending offer can accept it before opening the offer screen. Only a driver with
that screen open should delay the help link. Treat these signals separately.

Baseline `373eda8d`. The [native view](../../../apps/client/app/%28tabs%29/index.tsx#L6413-L6424)
combines the two counts and passes presence alone to help. On web the
[status](../../../apps/web/src/app/track/%5Bid%5D/page.tsx#L951-L957) reads presence alone.
[SupportHelpCard](../../../apps/web/src/app/track/%5Bid%5D/SupportHelpCard.tsx#L107)
passes elapsed time alone, defaulting the reviewer count to zero.

This plan covers the rider's own searching ride. Preserve proposal handling, WhatsApp,
shared rides, acceptance updates, the existing ride heartbeat and the search start
calculation. Leave the mobile apps, backend, pricing, translations, marketing prompt
and parity matrix untouched. Recheck #1434 (scheduled start) and #1474 (payment lines)
against master before implementation. Both change tracking for other reasons.

## Acceptance

For an online owner with no support proposal, use these cases after the stats read
settles. A dash means the existing search fallback is visible.

| Seconds searching | Pending offers | Viewing now | Count shown | Offer help |
| --- | --- | --- | --- | --- |
| 600 | 2 | 1 | 2 | No |
| 600 | 0 | 1 | 1 | No |
| 600 | 2 | 0 | 2 | Yes |
| 44 | 0 | 0 | — | No |
| 45 | 0 | 0 | — | Yes |

## Implementation after cross-plan approval

1. In `apps/web/src/screens/__tests__/trackRide.screen.test.tsx`, reproduce the table
   with the existing fake backend and the real page. Control presence at the hook
   boundary. Verify the two failures independently before changing the page.
2. In `apps/web/src/hooks/useRideOfferStats.ts`, read the existing
   [rideService.getRideOfferStats](../../../packages/api/src/services/ride.service.ts#L2942)
   immediately and every three seconds during an owned search. Use the authenticated
   user and current route id, matching the loaded ride's customer and id. Never poll
   for a guest, a stale route, a non-owner or a ride outside search. Use a single
   in-flight read per active search. On cleanup stop the timer and invalidate callbacks.
   Keep the snapshot scoped to the account, ride and search generation, so a late read
   cannot repopulate it after navigation, acceptance, cancellation or a new search.
   On null or error use presence alone until the next successful read.
3. In `apps/web/src/app/track/[id]/page.tsx`, pass pending count and current presence
   length to the shared [searchingDriverCount](../../../packages/utils/src/searchWait.ts#L199-L220).
   Use its result in the status text, plural selection and active indicator. Keep
   the existing expanding, nearby and empty states when that result is zero.
4. Pass only current presence length as `reviewingDriverCount` to `SupportHelpCard.tsx`
   for `searchHelpAvailable(elapsedSeconds, reviewingDriverCount)`. Preserve the
   scheduled start calculation and the independent proposal actions. Verify that help
   returns when the final viewer leaves after 45 seconds, even with pending offers.
5. Exercise lost presence, RPC failure and recovery, pending below presence, delayed
   responses across ride and account changes, and leaving search during a read.
   Confirm no extra offer reads after unmount and no change to cancellation, acceptance
   or support requests. Keep the existing shared service and presence channel. Never
   query individual offers or infer a dispatch deadline from a timer.

## Verification commands for the reviewer

Run from a checkout with workspace dependencies installed.

```sh
(cd packages/utils && ../../node_modules/.bin/vitest run --maxWorkers=1 src/__tests__/searchWait.test.ts)
(cd apps/web && ../../node_modules/.bin/vitest run --maxWorkers=1 src/screens/__tests__/trackRide.screen.test.tsx)
sed -n '941,960p;1094,1107p' 'apps/web/src/app/track/[id]/page.tsx'
sed -n '103,109p' 'apps/web/src/app/track/[id]/SupportHelpCard.tsx'
sed -n '6413,6425p' 'apps/client/app/(tabs)/index.tsx'
```

After implementation rerun the new cases and existing controls, web type checks
and the repository area check. In TG-14, validate a test ride with QA drivers on
Chrome desktop, Chrome Android and Safari iPhone. Compare counts to the native rider,
observe help before and after a driver opens and closes the offer, lose connectivity
and recover, then verify acceptance removes the search UI. Local tests use synthetic
data and do not cover devices or real delivery of offers.

## Reproduction on the baseline

On a disposable copy of `373eda8d` with workspace dependencies, run the controls
above first. All 58 web cases and 33 utility cases passed. Append this block only
in that copy to `apps/web/src/screens/__tests__/trackRide.screen.test.tsx`. It
reuses the authenticated rider fixture, real page and fake backend. The hoisted
mock supplies viewer counts without opening a real channel. Use the explicit
Spanish plural keys because the screen helper checks key existence before passing
the count. Keep the focused run separate from the controls.

```tsx
const viewers = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/hooks/useSearchingDrivers', () => ({
  useSearchingDrivers: () => ({ drivers: Array.from({ length: viewers.count }, () => ({})) }),
}));

describe('TG-18 search', () => {
  async function search(pending: number, viewing: number, seconds = 600) {
    viewers.count = viewing;
    row = ride({ status: 'searching', driver_id: null,
      created_at: new Date(Date.now() - seconds * 1000).toISOString() });
    backend.onPath('/rest/v1/rpc/get_ride_offer_stats', () => json([{ pending_count: pending }]));
    await renderScreen(TrackRidePage);
    await waitFor(() => getButton(rider('ride.cancel_ride')));
    await flush();
  }

  it('counts pending offers even with one viewer', async () => {
    await search(2, 1);
    await waitFor(() => expect(screenText()).toContain(web('track.drivers_reviewing_other', { count: 2 })));
  });

  it('hides help while a driver is viewing', async () => {
    await search(0, 1);
    expect(screenText()).toContain(web('track.drivers_reviewing_one', { count: 1 }));
    expect(screenText()).not.toContain(web('track.support_help_cta'));
  });

  it('offers help with no viewers after the threshold', async () => {
    await search(2, 0);
    expect(screenText()).toContain(web('track.support_help_cta'));
  });

  it('keeps help hidden at the start', async () => {
    await search(0, 0, 0);
    expect(screenText()).not.toContain(web('track.support_help_cta'));
  });
});
```

```sh
(cd apps/web && ../../node_modules/.bin/vitest run --maxWorkers=1 src/screens/__tests__/trackRide.screen.test.tsx -t 'TG-18 search')
```

Observed two failures and two passing controls. With two pending offers and one
viewer, the page displayed one. With one viewer at 600 seconds it offered help.
The link appeared with zero viewers after the threshold and stayed hidden at
the start. The fake stats response is available to the page, which does not yet
request it. In the implementation suite also assert the aggregate RPC argument
and that switching rides stops the previous request loop.

## Plan review

Pending `tg18-web-search-count-plan`. The route maps to dispatch and access.
The card itself maps to dispatch. Include money for context because the existing ride
service also calls corporateService. No service or payment edits are planned.
Review against the general, dispatch, access and money checklists. The personal
cross-review runner is unavailable in this workspace. Hold implementation for a
cross-plan verdict, then run area reviewers and code cross-review before delivery.
