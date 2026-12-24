# City settings and operational zones

The settings hub links to `/settings/cities` and `/settings/zones`.
Both are open to admins and super admins. Neither is on the marketing
or operator allow-list in `adminPanelAccess.ts`. The operator's separate
weather settings permission does not extend to zones. No feature flag
gates either route.

## Cities

The Active cities link opens a name-ordered read of `cities` with no
active filter. The city page uses the browser client directly. It
checks the four northeast and southwest coordinate fields for non-null
values. This indicates completeness only. The screen neither validates
the rectangle nor edits the bounds.

A separate unpaginated `rides.city_id` read supplies the ride counts.
The page counts returned rows with a city ID regardless of ride status.
A row limit can truncate the count. A failed lookup with no rows leaves
every city at zero without a separate warning.

## Zones and state changes

The zone page calls `adminService.getZones`, which omits the polygon.
The edit form passes only the name to `updateZone`, and only when the
person changed it. Type is read-only.
This page has no fare controls. City edits save name and time zone.
Both screens request a fresh list after saving an edit.

In each table the status is written on its own, after a question that
says what stops working: migration 00238 rejects rides picked up in an
inactive city. A failed write reports an error and leaves the badge
unchanged. In the zone page the question stays open to try again, and
the name is edited in a window, so nothing is cut on a phone. Canceling
an open edit cannot roll back a status change.

A zone with a row in `zone_fare_minimums`, such as the airport, can only
be turned on or off by a super admin (00725, DETAIL
`zone_super_admin_only`). Any admin can still rename it.

## Local checks

The route guard returned the expected results for both paths and all
four roles. For a simulated screen check use an inactive city with one
missing coordinate and a failed ride lookup. Expect the city to remain
listed, its bounds to be incomplete and its count to read zero. Mock a
status change that fails, then one that succeeds. The zone's question
stays open after the first and closes after the second.
