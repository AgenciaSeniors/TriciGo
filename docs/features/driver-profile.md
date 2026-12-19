# Driver profile seen by the passenger

## Ride context in the app

The active driver card and the ride detail link to the driver's **user**
ID and include the ride ID. `DriverProfileScreen` reads the ride again
on focus and on retry. It checks the customer and driver user IDs. A
legacy link without a ride ID tries the active ride and ride history.
The public review summary and recent reviews load separately.

For rides created at least 24 hours ago or a missing driver trip count,
the app also asks `get_past_driver_profile` for the **driver profile**
ID. Migration 00759 requires a ride with that driver and the caller as
customer. It can return an abbreviated name, completed driver trip count
and the current active vehicle's make, model and color. The vehicle may
have changed since the ride. That projection excludes phone and plate.

The call and chat controls require an active ride in the store matching
the freshly read ride and driver. Calling also requires a phone number.
Reporting requires the matched ride. The `formal_disputes_enabled` flag
routes the report to either the dispute form or help with the ride
attached. The flag does not gate viewing the profile.

## Web

A tracking card with the driver's user ID links to the signed-in web
profile. The page reads identity, driver details and reviews in parallel
and can show partial results. It has no in-profile call or chat buttons.
An unavailable review feed can look empty.

Check locally with a synthetic active ride, a different ride for the
same driver, an older completed ride and a failed read followed by retry.
Check the report destinations with both switch values. Intercept calls
and stop before submitting any form.
