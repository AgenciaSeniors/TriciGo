# Ride reviews in the panel

Open `/reviews` as admin, super admin, operator or marketing. Marketing
reads reviews under 00663. The operator has `moderation.act` under
00673. Only admins and super admins have `reviews.feature`. There is no
page switch.

## Reading the list

- The request orders by creation time, newest first. It fetches one
  extra row to decide whether another page follows the 20 shown.
  Column sorting reorders the loaded page only.
- The star filter selects one exact rating. Both date inputs use
  Havana days, from midnight through the end of the selected last day.
  Clearing dates preserves the rating. Each filter change resets paging.
- The three summary queries ignore list filters. Today starts at Havana
  midnight. The average uses the ratings returned by a separate query.
- The reviewer comes first. A wide screen shows the comment, date and
  up to three tags with a count of any others. The tag keys come from
  `review_tag_definitions` through `review_tags.tag_id`.

## Decisions

`ops_set_review_visibility` receives the previous visibility. It refuses
a stale change or an action by either person in the review. The page
refreshes the list on a stale response. A separate admin action updates
`is_featured`. A star in the status column indicates that flag even if
the review is hidden. Neither action resolves a report. See
[incident handling](panel-incidents.md) for a decision on a report.

Use synthetic visible and hidden rows for each role. Check the two
independent flags, a stale response and a filtered result spanning two
pages. Do not change a live review.
