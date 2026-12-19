# Ride ratings and reviews

## Leaving a review

- A customer and the assigned driver's user account can rate each other
  on a completed ride (00312, `can_review_ride`). Each reviewer gets one
  review per ride. `reviewService.submitReview` checks for an existing
  review before inserting and recovers an existing row on duplicate retry.
- Riders can rate on the completion screen or later from ride details in
  the app and on the web. The web tracking page also uses `RateDriverCard`.
  Drivers see `RiderRatingSheet` at completion after any excess-distance
  prompt. They may skip it.
- Ratings use one to five stars. Comments are optional. The rider app
  completion screen limits them to 500 characters. Ride details and the
  web allow up to 1,000, also the shared schema and server limit (00655).
- `categorized_ratings_enabled` (00043) controls optional tag choices.
  The star rating works independently. Four or five stars show positive
  choices and one to three show negative ones. The mobile ride detail
  form uses only stars and a comment. The service attaches tags after
  saving the review. A tag failure does not undo the rating.
- TG-177 reproduced an extra tag request with the switch off. In
  `RideCompleteView` the first tag is preselected on category change
  even when the choices are hidden. Submission reads that selection.
  The web card explicitly checks the switch before sending tags.

## Reading and reporting

The rider app and web driver profiles show recent reviews. Signed-in
users can read visible reviews about a ride's driver. Reviews about
passengers are restricted to the author, subject and admins (00645).

In the driver app, Earnings links to My reviews when the selected period
has earnings or completed trips. The review list itself is independent
of this period. It fetches 20 visible reviews per page, newest first.
The average and distribution come from `get_review_summary` (00026).
The profile rating can also include late cancellation events (00372).
Reporting a review through the flag requires confirmation. Only the
reviewed user can call `report_review` for that review (00436).
It opens an incident. The review stays visible while the team investigates.

With synthetic fixtures, compare a first submission with a retry and
a missing driver. Change ratings across the three/four-star boundary,
inspect the tags, then check the empty and populated review list,
pull to refresh and cancel the report dialog.
