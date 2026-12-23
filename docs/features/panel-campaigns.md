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

## Province and code

The segment `by_province` (migration 00798, passengers only) uses the
province of the last pickup: the pickup point of the person's newest
request in any status, placed on `cuba_admin_areas` level 4. Without a
request, or outside the 16 provinces, it is `unknown`. The panel sends the
ISO code (`CU-03` is La Habana) and `admin_segment_users` returns it as
`last_pickup_province`. It is where they asked for a ride, not where they
live. `by_city` stays only to name old rows: it compared `users.city_id`,
which no account has, so it never reached anybody.

A campaign offers only codes that anybody can use when it goes out:
public, approved, active, started, not ended (the end is excluded) and
with uses left. `campaignCodeStatus` in `@tricigo/utils` is the rule, and
`supabase/functions/_shared/campaign-code.ts` is its copy for
`send-campaign`; `campaign-code.test.ts` compares both. The page applies
it to the chosen time, reads the code again on confirm, and
`send-campaign` checks it right before sending. If it no longer applies or
cannot be read, nothing goes out through any channel, the campaign ends
`failed` and `last_error` keeps the reason (`promo_expired`,
`promo_missing` and so on), which the list shows in words. Only the
e-mail carries the code. A push does not.

## Schedule and counts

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
`segmentsUnavailable.screen.test.tsx`, `campaignPicker.screen.test.tsx` and the service's
`campaign.test.ts` without creating, sending or canceling any campaign.
