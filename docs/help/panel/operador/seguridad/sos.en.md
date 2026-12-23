---
{
  "title": "Handle an SOS and find it again during a shift",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "sos"
  ],
  "screens": [
    "apps/admin/src/app/page.tsx",
    "apps/admin/src/app/incidents/page.tsx",
    "apps/admin/src/app/incidents/[id]/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Select **SOS activo** in the bell. If you do not have the notice, open **Incidentes** and check **Abiertos**. Look for the SOS row.
2. In the details the bell opens, check **Reportado por** and write down the phone number. If it appears, check **Viaje relacionado** too. The alert can come from a rider or from a driver.
3. When you start working on the case, select **Investigar**. After that the bell stops showing it and the list does not open the details. If you need the phone numbers, type the 8 characters of the **Viaje** column in the search box of **Viajes** and open the ride.
4. When the work is over, find the case under **En investigación** and select **Resolver**.

If you are told that the case changed, open it again and check the status before you continue. An SOS in the panel does not prove that a call was completed or that the text messages arrived.

If a driver uses SOS without a trip under way, the panel does not receive it.
