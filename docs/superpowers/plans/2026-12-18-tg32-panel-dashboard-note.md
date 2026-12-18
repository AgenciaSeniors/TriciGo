# Panel home and live map

Admins, super admins and operators can open both `/` and `/live-map`.
Marketing has neither route. The home filters work queues through
`canOpenPanelPath`. Only admins and super admins see the commission
card and the suggested places queue. No feature flag gates these pages.

## Home counts

Every 30 seconds the home requests shared dashboard metrics, the six
most recent rides through `panelReadService` and five driver profiles
under review. Each request can fail independently and leave a previous
result visible. A dash in a counter means the value is unknown. A failed
`ops_vehicles_to_review` read leaves the other metrics available.

Migration 00777 defines the current `get_admin_dashboard_metrics`.
Requests, completions and cancellations use rides created since midnight
in Cuba. Commission sums final snapshots for rides completed since that
midnight. Those numbers and the online driver count exclude test accounts.
Active rides, searching rides and work queues can include them.

## Map coverage

The active rides card opens the live map. Every 30 seconds the map calls
`adminService.getRides` for up to 100 rides in each of six active states,
including arrival at destination. A failed status read can silently omit
that group. A missing or invalid pickup point removes the ring but the
ride can still appear in the filtered table.

The map also polls `adminService.getOnlineFleet` every 30 seconds and
refreshes it on driver profile updates. The fleet RPC selects approved
online drivers with a location. Missing or invalid heartbeats and those
older than three minutes take priority over the ride state. Those drivers
remain filterable but are excluded from the map's online count. A failed
fleet read clears that layer and shows a warning while rides remain usable.

## Synthetic checks

Compare a ride requested before midnight and completed afterward with
a ride requested and completed today. Both can contribute commission
today. Only the second belongs in today's request and completion counts.
On the map, provide a ride without pickup coordinates and an assigned
driver whose last signal was four minutes ago. Expect a table row, no
pickup ring and a driver under the no-signal filter. Select the same
filter again to clear it. No live accounts or locations are needed.
