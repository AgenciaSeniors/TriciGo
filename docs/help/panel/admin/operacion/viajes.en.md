---
{
  "title": "Check the charge for a ride or cancellation",
  "date": "2026-12-23",
  "audience": "panel/admin",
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

1. In **Operación**, open **Viajes**. Enter the eight-character code preceded by #. To search by date, select **Filtros** and set **Desde** and **Hasta** to the day the ride was requested in Cuba, even if it finished the next day.
2. Open the row and compare **Origen**, **Destino** and **Método de pago**. Check the record header. **Estimado** is a forecast. For a finished ride, look for **Total cobrado**. A cancellation says **No se cobró nada**. **Tarifa de cancelación** only appears on old rides, from when canceling had a charge.
3. If a **Desglose de tarifa** is available, check for **Descuento**, **Espera** or **Propina** before treating a difference as an error.

Stay in the record to investigate a charge. If the ride is assigned to you, opening **Asistir** records that you opened it and stops automatic handover. Review any difference between the estimate and the charge before considering an adjustment.
