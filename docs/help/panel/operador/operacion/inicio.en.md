---
{
  "title": "Check pending work and find a ride on the map",
  "date": "2026-12-23",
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

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. On **Pulso general**, find **Lo que espera**. Select **Incidentes abiertos** or **Vehículos por revisar** to open the corresponding list. If you see a dash (—), check the list before assuming it is empty.
2. To follow a ride, return to **Pulso general** and open **Viajes activos**. On **Mapa en vivo**, the layers **Viajes** (rides) and **Conductores en línea** (drivers online) are already on: if you select one, it is hidden. A hollow circle marks the pickup point. A vehicle icon or solid dot shows the driver's last known position.
3. Select a ride status such as **Buscando**. The table below the map lists rides with that status, including those without a usable pickup location. Select the status again to clear the filter. Use **Encuadrar puntos** to bring the markers back into view.
4. Select the driver's marker and check **Última señal**. If you see **Sin señal**, the position may be out of date. Follow **Ver viaje** (view ride) when available to check the associated ride.

If you see **Capa de conductores no disponible** (driver layer unavailable), you can still check the rides layer. Wait for the next refresh, in about 30 seconds, before checking drivers again.

The map loads up to 100 rides per status. If a ride is missing, open **Viajes** from the menu and look it up.
