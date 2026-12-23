---
{
  "title": "Check pending work and find a ride on the map",
  "date": "2026-12-18",
  "audience": "panel/operador",
  "features": [
    "panel-dashboard"
  ],
  "screens": [
    "apps/admin/src/app/page.tsx",
    "apps/admin/src/app/live-map/page.tsx"
  ]
}
---

1. On **Overall pulse**, find **What is waiting**. Select **Open incidents** or **Vehicles to review** to open the corresponding list. If you see a dash (—), check the list before assuming it is empty.
2. To follow a ride, return to **Overall pulse** and open **Active rides**. On the live map, turn on **Viajes** (rides) and **Online drivers**. A hollow circle marks the pickup point. A vehicle icon or solid dot shows the driver's last known position.
3. Select a ride status such as **Searching**. The table below the map lists rides with that status, including those without a usable pickup location. Select the status again to clear the filter. Use **Fit points** to bring the markers back into view.
4. Select the driver's marker and check **Last signal**. If you see **No signal**, the position may be out of date. Follow **Ver viaje** (view ride) when available to check the associated ride.

If you see **Capa de conductores no disponible** (driver layer unavailable), you can still check the rides layer. Wait for the next refresh, in about 30 seconds, before checking drivers again.

The map loads up to 100 rides per status. If a ride is missing, open **Rides** from the menu and look it up.
