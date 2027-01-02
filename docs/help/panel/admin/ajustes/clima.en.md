---
{
  "title": "Check weather pricing and declare rain",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-weather"
  ],
  "screens": [
    "apps/admin/src/app/settings/weather/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

Open **Operación** → **Clima y lluvia**. Check the multiplier and the time of the last weather check. The system samples five locations in Havana every 15 minutes and applies one surcharge nationwide. Refreshing the page reloads the available readings.

1. If it is raining and the automatic surcharge does not reflect it, find **Lluvia a mano** and select **Está lloviendo**.
2. Review the multiplier and the end time in Cuba. The change affects new rides nationwide for two hours. Rides already requested keep their price. If the automatic surcharge is higher, the higher of the two applies.
3. Confirm with **Está lloviendo**. Wait for **Guardado correctamente** and check the end time. If saving fails, refresh the page and check the status before trying again.
4. If the rain stops early, select **Apagar** and confirm. The automatic surcharge may still apply. The manual declaration expires after two hours.

Only a super admin can enable or disable weather pricing. If you have that role, first check for an active rain declaration. Use the weather pricing control and confirm the change. Disabling it suspends the surcharge nationwide. If you enable it again before the declaration expires, the manual surcharge can apply again.
