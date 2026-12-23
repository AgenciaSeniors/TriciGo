---
{
  "title": "Comparar las cifras del día y ubicar los viajes activos",
  "date": "2026-12-18",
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

1. Abre **Pulso general**. Selecciona **Pedidos hoy** para ver los viajes solicitados desde la medianoche de Cuba. **Completados hoy** y **Cancelados hoy** muestran cuántos de esos pedidos llegaron a cada estado.
2. Abre **Comisión hoy** para revisar lo que ganó TriciGo por los viajes finalizados hoy. Por ejemplo, si un viaje se pidió anoche y terminó esta madrugada, su comisión entra en la cifra de hoy, pero el viaje pertenece a los pedidos de ayer.
3. Vuelve a **Pulso general** y selecciona **Viajes activos** para abrir **Mapa en vivo**. Usa **Conductores en línea** y **Viajes** para mostrar u ocultar cada capa. Los círculos huecos indican puntos de recogida. Los vehículos y los puntos sólidos representan a los conductores.
4. Elige **Buscando** para ubicar los pedidos que esperan conductor. Vuelve a elegir ese estado para quitar el filtro. Si moviste el mapa, usa **Encuadrar puntos** para ver las ubicaciones que pasan los filtros.

Las cifras del día excluyen las cuentas de prueba. Los viajes activos y las colas de **Lo que espera** pueden incluirlas. Si aparece una raya (—) en un contador, falta el dato. Abre la lista correspondiente antes de dar la cola por vacía.

El mapa carga hasta 100 viajes por estado. Si falta un viaje, búscalo en **Viajes** desde el menú.
