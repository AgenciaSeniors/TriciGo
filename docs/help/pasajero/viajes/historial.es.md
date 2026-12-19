---
{
  "title": "Buscar un viaje y guardar el historial",
  "date": "2026-12-19",
  "audience": "pasajero",
  "features": [
    "ride-history"
  ],
  "screens": [
    "apps/client/app/(tabs)/rides.tsx",
    "apps/client/app/ride/[id].tsx",
    "apps/web/src/app/rides/page.tsx",
    "apps/web/src/app/rides/[id]/page.tsx"
  ]
}
---

1. Abre **Mis viajes** en la app. Toca **Filtros** y elige el **Tipo de servicio** o el **Método de pago**. Puedes combinar ambos.
2. Para buscar un envío, elige **Mensajería**. Si solo quieres ver los envíos en bicicleta, elige **Bicicleta**.
3. Toca un viaje para ver los detalles. Si no lo encuentras, usa **Limpiar filtros** y luego **Cargar más** al final de la lista.
4. Cuando veas los viajes que necesitas, toca el icono de descarga junto al título (**Exportar CSV**) y elige dónde guardar o compartir el archivo.

En la web, abre **Historial de viajes**. En **+ Más filtros**, abre **Servicio**. También puedes indicar las fechas. Pulsa **Cargar más viajes** antes de exportar si necesitas viajes anteriores.

Además de los filtros de la app, verás **Triciclo Premium** y **Triciclo Cargo**. Ambos buscan viajes de pasajeros. Para buscar un envío, elige **Mensajería**. Que un vehículo aparezca en el historial no significa que puedas pedirlo hoy.

El archivo solo incluye los viajes que ya cargaste. Los encabezados están en español. **Tarifa CUP** y **Tarifa TriciCoin** corresponden al mismo viaje. No sumes los importes. Consulta **Método de pago** para ver la opción elegida. El archivo contiene direcciones. Revisa a quién se lo envías.
