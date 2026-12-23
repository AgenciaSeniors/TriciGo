---
{
  "title": "Atender un SOS y volver a encontrarlo durante el turno",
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

1. Selecciona **SOS activo** en la campana. Si no tienes el aviso, abre **Incidentes** y revisa **Abiertos**. Busca la fila SOS.
2. En el detalle que abre la campana, comprueba **Reportado por** y anota el teléfono. Si aparece, revisa también **Viaje relacionado**. La alerta puede venir de un pasajero o de un conductor.
3. Cuando empieces a trabajar en el caso, pulsa **Investigar**. Después la campana deja de mostrarlo y la lista no abre el detalle. Si necesitas los teléfonos, escribe los 8 caracteres de la columna **Viaje** en el buscador de **Viajes** y abre el viaje.
4. Al terminar la atención, busca el caso en **En investigación** y pulsa **Resolver**.

Si te avisan que el caso cambió, vuelve a abrirlo y comprueba el estado antes de continuar. Un SOS en el panel no demuestra que se haya completado una llamada ni que hayan llegado los SMS.

Si un conductor activa el SOS sin un viaje en curso, el panel no lo recibe.
