# Place records, suggested places and validation metrics

Admins, super admins and marketing can open `/pois`, `/pois/submissions`
and `/validation`. Operators cannot. Only admins and super admins have
`pois.act`. Marketing has read access to these screens under migration
00663. No feature flag gates them. Several list filters, status badges
and the place edit button still use literal Spanish. The English and
Portuguese articles retain those visible labels.

## Catalog

The list calls `poiService.list` with a page size of 50. Only active places
are included initially. The team-edited filter is independent of the
active filter. The EDITADO badge reflects `is_admin` and CERRADO reflects
an inactive catalog record. Neither verifies opening hours.

Deactivation requires confirmation and hides the place from searches.
The eye action on an inactive row reactivates it. Unlocking is a separate
confirmation available for team-edited records whose source is not admin.
It allows an upstream sync to replace edits. These changes go through
`admin_update_poi`.

## Suggestions and metrics

The list starts at pending. For each status `poiService.listSubmissions`
requests up to 100 rows at offset zero. The second read for attribution
is optional. Missing attribution can leave the suggestion visible with
an unavailable label. A failed list read has a retry action.

Only pending suggestions offer decisions to callers with `pois.act`.
The page confirms approval before calling `approve_poi_submission`.
Rejection requires a nonblank reason for `reject_poi_submission`, which
only updates the row. The panel shows the reason under the place name.
No app shows it and no notice is sent, although the dialog text
(`poi_submissions.reject_message`) says the submitter will see it.

The registry also includes the separate validation report. It requests
`get_auto_accept_rate`, `get_auto_nav_rate` and `get_override_frequency`
for 7, 14 or 30 days. The last query requests up to 20 rows. There are
no place decisions on this screen.

## Local checks

The four-role checks passed for all three routes and the action guard.
For a synthetic screen check, provide an inactive imported place, an
edited active place and a pending suggestion whose attribution fails.
Check that marketing can read the suggestion without decision buttons.
For an admin, check that a blank rejection reason keeps confirmation
disabled. Use simulated service responses only.
