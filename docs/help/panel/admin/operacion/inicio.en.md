---
{
  "title": "Compare daily figures and locate active rides",
  "date": "2026-12-23",
  "audience": "panel/admin",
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

1. Open **Pulso general**. Select **Pedidos hoy** to see rides requested since midnight in Cuba. **Completados hoy** and **Cancelados hoy** show how many of those requests reached each status.
2. Open **Comisión hoy** to check what TriciGo earned on rides completed today. For example, a ride requested last night and completed after midnight contributes to today's commission but belongs to yesterday's requests.
3. Return to **Pulso general** and select **Viajes activos** to open **Mapa en vivo**. Use **Conductores en línea** and **Viajes** (rides) to show or hide each layer. Hollow circles mark pickup points. Vehicle icons and solid dots represent drivers.
4. Select **Buscando** to locate requests waiting for a driver. Select that status again to clear the filter. After moving the map, use **Encuadrar puntos** to bring the locations matching your filters back into view.

Daily figures exclude test accounts. Active rides and the queues under **Lo que espera** can include them. A dash (—) means the count is unavailable. Open the corresponding list before assuming the queue is empty.

The map loads up to 100 rides per status. If a ride is missing, open **Viajes** from the menu and look it up.
