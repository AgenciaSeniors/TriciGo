# TG-33 · Offline category search after changing cities

The rider's seven-day geocode cache uses the search words alone. A rider
who asked for hotels in Havana can see those results after reaching
Matanzas. The displayed distances update when GPS replaces the last
known position, but the cached list was chosen just once.

1. Reproduce with synthetic locations and a failing network on the real
   rider search screen. Check both the shortcut and a late position fix.
2. For saved category results only, show nearer matches first and ignore
   unusable coordinates. Save with each search the point it was made from,
   to about 1 km. If the rider is still within the first proximity band of
   that point (25 km, inclusive), every row stays: the nearest hotel of a
   rural area can be farther than the band, and the search with a connection
   lists it. If the rider left that area, or an older version did not save
   the point, keep only the rows within the band, as the web nearby rule
   does. If no saved row qualifies, try the rows still in memory. Derive the
   list and connection notice from the latest position, without another
   request.
   - The rule applies when the words that failed or the words now in the box
     are a category, so a distant place found by its name leaves the list as
     soon as the rider asks for a category. The saved point does not count
     there: that place was listed for its name.
   - Typing further keeps the rows that still fit ("hotel", "hoteles") and
     their notice, also when nothing was saved for the new words.
3. Keep named queries and nationwide searches intact. Check provider credit,
   retry, empty results, a location update without a second request and
   compatibility with the independent ranking PR #2193.
4. Run rider regressions, static checks and the PR gate. On a device, repeat
   the trip with a warm cache, go offline, tap Hotels, allow GPS to settle,
   reconnect and retry. Confirm selection on the map before requesting a ride.

No change to live search eligibility, location acquisition, permissions, the
server, dispatch or pricing. This cannot recover places never returned by the
server and does not certify a physical device or open the pilot.
