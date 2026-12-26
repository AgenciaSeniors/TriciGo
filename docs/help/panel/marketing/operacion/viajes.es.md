---
{
  "title": "Consultar viajes sin mezclar pruebas, estimaciones y cobros",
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

1. Abre **Viajes** y pulsa **Filtros**. En **Cuentas de prueba**, selecciona **Sin cuentas de prueba** para revisar actividad real. Si el filtro falla, **Ver la lista completa** vuelve a incluir las pruebas. Evita usar ese resultado como total de actividad real.
2. Ahí mismo, ajusta **Desde** y **Hasta** por fecha de solicitud en Cuba. Usa **Completados** o **Cancelados** para revisar cada grupo. Abre una fila y confirma **Origen** y **Destino** en **Resumen**.
3. Compara **Tarifa estimada** con **Tarifa final**. Un guion indica que no se muestra el importe final. **No se cobró nada** es una indicación explícita. En **Pasajero y conductor** puedes consultar las fichas vinculadas cuando estén disponibles.

Marketing puede abrir el detalle de un viaje en modo de consulta. No tiene acceso a **Asistir**, a la conversación ni a la cancelación del viaje. Para una intervención, pasa el código del viaje al equipo de operaciones por un canal interno.
