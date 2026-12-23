# Reviewing a campaign without sending it

The growth menu links to `/campaigns` and `/segments`. In
`packages/utils/src/adminPanelAccess.ts` both routes allow admin, super
admin and marketing. Operators have neither route. Both help audiences
share these screens with no feature flag.

## Audience and delivery

The segments page calls `campaignService.segmentCounts` and
`segmentUsers` for passengers. Its export reads the whole segment in
pages of 1,000. Migration 00787 excludes test accounts and anyone with
a driver profile from passenger groups, even if driver registration is
unfinished. The campaign form calls `audienceCount` for its own selection.
If the count RPC is missing, the fallback uses a one-row passenger
query for the total. It cannot supply a driver estimate.

Both pages use `cityService.getAllCities` and pass a city ID despite the
province label in Segments. The campaign form also offers a promotion
picker. A selection cannot guarantee availability at delivery. Follow
the cautions in `2026-12-18-TG-142-passenger-campaign-audiences.md`,
parts C and D. Leave codes out and avoid relying on province targeting.
The passenger exclusion in part A does not resolve those two questions.

The initial form selects immediate delivery. A future schedule uses
Havana time. The dialog previews the current count, which can be zero
for a scheduled campaign. Recipients are resolved again at delivery.
Push preferences and confirmed email addresses with marketing consent
affect delivery. The shared `campaign-send.ts` uses the larger channel
count for `sent_count`. It cannot establish readership or the number of
unique people reached across both channels.

## Local review

Use a synthetic passenger group in a local fixture. Select the group
that never requested a ride, then switch to drivers. The form resets
that passenger-only selection to all drivers. Review the selection
before proceeding. Close the form without confirming. For cancellation
checks, compare synthetic scheduled rows with different creators.
Admins and super admins can cancel either row. Marketing can cancel
only its own. Migration 00649 enforces the creator check in
`cancel_campaign`. Once claimed for sending, a row is no longer
cancelable. Review `segmentExport.screen.test.tsx`,
`segmentsUnavailable.screen.test.tsx` and the service's
`campaign.test.ts` without creating, sending or canceling any campaign.
