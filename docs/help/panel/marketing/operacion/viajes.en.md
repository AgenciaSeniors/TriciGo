---
{
  "title": "Check rides while separating test records, estimates and charges",
  "date": "2026-12-23",
  "audience": "panel/marketing",
  "features": [
    "panel-rides"
  ],
  "screens": [
    "apps/admin/src/app/rides/page.tsx",
    "apps/admin/src/app/rides/[id]/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Viajes** and select **Filtros**. Under **Cuentas de prueba**, choose **Sin cuentas de prueba** to review real activity. If the filter fails, **Ver la lista completa** includes test records again. Avoid reporting this result as a total for real activity.
2. In the same place, set **Desde** and **Hasta** by request date in Cuban time. Use **Completados** or **Cancelados** to check each group. Open a row and verify **Origen** and **Destino** in **Resumen**.
3. Compare **Tarifa estimada** with **Tarifa final**. A dash means the final amount is unavailable. **No se cobró nada** explicitly reports no charge. Under **Pasajero y conductor**, you can open linked records when available.

Marketing can open read-only ride details. You cannot open **Asistir**, access the conversation or cancel a ride. For intervention, pass the ride code to operations through an internal channel.
