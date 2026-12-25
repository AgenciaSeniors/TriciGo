---
{
  "title": "Dar seguimiento a un objeto perdido durante el turno",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-lost"
  ],
  "screens": [
    "apps/admin/src/app/lost-found/page.tsx"
  ]
}
---

1. En **Objetos perdidos**, **Reportados** muestra los que el conductor todavía no ha respondido. **Viaje** solo muestra un código: para ver los teléfonos, busca sus 8 primeros caracteres en **Viajes**.
2. Cuando el conductor responde, el reporte pasa a **Encontrados** o **No encontrados**. Ábrelo ahí y lee **Respuesta del conductor**.
3. Para revisar una devolución acordada, elige **Entrega agendada** y abre el reporte. En **Detalles de entrega** puedes ver el lugar, las indicaciones o la tarifa si están registrados.
4. Anota las gestiones pendientes en **Notas internas** y pulsa **Guardar notas** antes de abrir otro reporte. El texto sin guardar se pierde.

No uses **Cerrar reporte** mientras falte la respuesta o la devolución: con el reporte cerrado, el conductor ya no puede registrarlas en su app. Si el reporte ya está cerrado o el objeto figura como devuelto, solo puedes actualizar las notas.
