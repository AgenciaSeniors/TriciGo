# TG-10 · Web tracking for two active rides

The account holder can have a personal ride and a guest ride at the same time (Jira 10880). The shared banner tells the holder they are being picked up even when they are staying home.

1. Render both rides against synthetic responses. Check each title, destination, status and tracking link, including order changes, tab visibility, reconnect and the other ride while tracking.
2. Reproduce the shared second-person wording in Spanish, English and Portuguese. Use neutral passenger statuses in the web catalog. Preserve delivery-specific messages.
3. Measure the rendered pair in offline Chromium with the bundled font, both themes and enlarged text. If links or titles overflow, scope the fix to the existing banner rules, then repeat the measurements around the phone breakpoint.
4. Run web tests, types, lint, translation parity and repository checks. Revert the presentation patch as a unit if it regresses other active rides.

No booking, polling, location, API, database, flag or native changes. Synthetic checks do not replace device validation or unblock activation.

## Verification commands for the reviewer

From the repository root with workspace dependencies installed:

```sh
pnpm --dir apps/web exec vitest run activeRideBannerPair zoomLayout bookRideRequested
pnpm --dir apps/web exec tsc --noEmit --incremental false
node scripts/check-i18n-parity.mjs
```

For visual QA, supply a synthetic personal ride in progress and a guest ride at pickup. Render ActiveRideBanner on /book. Inspect the two status regions with the bundled Montserrat font in light and dark themes. At 320, 360, 640, 641, 768, 960 and 1366 CSS pixels, set the root font to 16, 24 and 32 pixels. The title must fit its column, the tracking link must fit the viewport and remain at least 44 pixels high, and the page must have no horizontal scroll. Tab and Enter on each link should address the corresponding ride. Repeat in Spanish, English and Portuguese. The destination can still truncate for very long addresses.

## Review scope

Only the shared web banner styles and passenger status copy change at runtime. The paired screen exercises the existing service through the fake backend, with location sharing stubbed. Sensitive guest rollout work remains separate in the TG-10 compatibility plan and TG-417.

## Follow-up · Short viewports

In a 641 by 480 viewport at 200% text, tabbing to the second link leaves its bottom at 479.56px and its 4px focus outline partly outside the viewport. Cover the link's scroll margin in the zoom suite, reserve enough space for the outline and its offset, and repeat forward and reverse tabbing in default and forced colors at 320, 360 and 641px.

## Separate follow-up · Pickup step after opening a banner

Pending independent review. The banner link and destination are correct. The existing timeline still says “En camino a recogerte” to an account holder who is staying home. This step remains unchanged in the delivery.

The synthetic guest tracking screen reproduced the issue in ES, EN and PT. A catalog-only experiment passed the three screen cases but failed the existing Spanish fallback contract in i18nKeys.test.ts. The next change must cover these paths together:

- The three web catalogs, key `track.step_en_route`. Use “En camino al punto de recogida”, “On the way to the pickup point” and “A caminho do ponto de embarque”.
- The Spanish defaultValue in `apps/web/src/app/track/[id]/page.tsx` and `apps/web/src/app/track/share/[token]/page.tsx`. Both pages are classified under dispatch and the first also under access. Keep permissions, fetching, route selection and state untouched.
- Render the guest tracking screen in all three languages with a driver en route. Check both the guest label and pickup step. Verify personal and shared tracking as well.

Run the following without live requests. Keep the fallback consistency check intact.

```sh
pnpm --dir apps/web exec vitest run i18nKeys trackRide.screen trackShare.screen activeRideBannerPair
pnpm --dir apps/web exec vitest run
node scripts/check-i18n-parity.mjs
```
