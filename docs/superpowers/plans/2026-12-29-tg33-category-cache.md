# TG-33 · Offline category search after changing cities

The rider's seven-day geocode cache uses the search words alone. A rider
who asked for hotels in Havana can see those results after reaching
Matanzas. The displayed distances update when GPS replaces the last
known position, but the cached list was chosen just once.

1. Reproduce with synthetic locations and a failing network on the real
   rider search screen. Check both the shortcut and a late position fix.
2. For saved category results only, reuse the first proximity band (25 km,
   inclusive) used by the web nearby rule. Ignore unusable coordinates and
   show nearer matches first. If no saved row qualifies, try the rows still
   in memory. Derive the list and connection notice from the latest position,
   without another request or a change to storage.
3. Keep named queries and nationwide searches intact. Check provider credit,
   retry, empty results, a location update without a second request and
   compatibility with the independent ranking PR #2193.
4. Run rider regressions, static checks and the PR gate. On a device, repeat
   the trip with a warm cache, go offline, tap Hotels, allow GPS to settle,
   reconnect and retry. Confirm selection on the map before requesting a ride.

No change to live search eligibility, location acquisition, permissions, the
server, dispatch or pricing. This cannot recover places never returned by the
server and does not certify a physical device or open the pilot.
