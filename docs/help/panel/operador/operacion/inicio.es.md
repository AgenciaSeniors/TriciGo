---
{
  "title": "Revisar los pendientes y localizar un viaje en el mapa",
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

1. En **Pulso general**, busca **Lo que espera**. Elige **Incidentes abiertos** o **Vehículos por revisar** para abrir la lista correspondiente. Si ves una raya (—), comprueba la lista antes de darla por vacía.
2. Para seguir un viaje, vuelve a **Pulso general** y abre **Viajes activos**. En **Mapa en vivo**, las capas **Viajes** y **Conductores en línea** ya vienen encendidas: si pulsas una, se oculta. El círculo hueco marca la recogida. El vehículo o punto sólido indica la última posición conocida del conductor.
3. Elige un estado de viaje, por ejemplo **Buscando**. La tabla debajo del mapa muestra los viajes de ese estado, incluso si falta la ubicación de recogida. Vuelve a elegir el estado para quitar el filtro. Si perdiste de vista los puntos, usa **Encuadrar puntos**.
4. Selecciona el símbolo del conductor y comprueba **Última señal**. Si aparece **Sin señal**, la ubicación puede estar desactualizada. Usa **Ver viaje** si aparece el enlace para consultar el viaje asociado.

Si ves **Capa de conductores no disponible**, todavía puedes consultar la capa de viajes. Espera la próxima actualización, en unos 30 segundos, antes de volver a comprobar los conductores.

El mapa carga hasta 100 viajes por estado. Si falta un viaje, búscalo en **Viajes** desde el menú.
