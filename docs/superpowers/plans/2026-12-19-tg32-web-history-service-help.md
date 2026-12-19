# TG-32 · Web ride history service filters

## Goal

Resolve [the follow-up to #1723](https://edua56621636.atlassian.net/browse/TG-32?focusedCommentId=12910).
The rider guide equates the web and app service menus. A history filter
does not establish whether a service can be requested today.

## Plan

1. Compare the entries rendered from `SERVICE_SLUGS` in
   `apps/web/src/app/rides/page.tsx` with `HISTORY_SERVICE_TYPES` in
   `apps/client/app/(tabs)/rides.tsx`. Check labels in all three
   `web.json` catalogs. Keep row labels separate from filter options.
2. Exercise the web selector with synthetic history. Inspect the
   requests built by `rideService.getRideHistoryFiltered` for Premium,
   Cargo and the delivery option. Check the actual queries before
   recommending a filter for a parcel.
3. Compare the existing Spanish, English and Portuguese rider guides
   with those findings. Correct only the web paragraph. Keep driver
   help, the shared technical note and the CSV instructions unchanged.
4. Repeat the content checks, the web history suite, the help inventory
   and locale parity. No live rides, accounts or service changes.
