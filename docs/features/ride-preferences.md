# Rider preferences

Today no screen of the rider app opens the editor. Its only link is inside
`ReviewingView`, a booking step nothing opens. On the web the profile link
leads to a page that checks `ride_preferences_enabled` before showing the
controls, and `/book` links to it with the flag on. Migration 00046 introduces preferences.
The apps read the customer profile through `customerService.ensureProfile`.
The mobile editor also mirrors each change to the local ride draft.

- Quiet mode and conversation are mutually exclusive. Both may be off.
  On loading conflicting legacy values, both editors prefer quiet mode.
  The mobile screen also writes the repair back to the profile.
- Temperature is a single choice. Luggage space is independent of the
  list of accessibility needs, which allows multiple selections.
- Both editors debounce writes to `customer_profiles.ride_preferences`
  by 500 ms. Leaving immediately can cancel a pending save. A local
  switch change alone does not prove the write succeeded.
- Booking passes the preferences as `rider_preferences`. The driver
  sees the chips in `DriverTripView` after acceptance. These preferences
  do not guarantee a particular vehicle or assistance.

With a synthetic profile, try both conversation toggles in succession,
select two accessibility needs and wait for the save. Reopen the editor
and compare the stored values with the next booking payload. Check a
failed save and immediate navigation separately.
