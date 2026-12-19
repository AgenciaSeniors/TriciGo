---
{
  "title": "Buscar un viaje y guardar el historial",
  "date": "2026-12-18",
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
2. Toca un viaje para consultar sus detalles. Si falta el que buscas, usa **Limpiar filtros** y luego **Cargar más** al final de la lista.
3. Para guardar una copia, toca el icono de descarga junto al título (**Exportar CSV**) y elige dónde guardar o compartir el archivo.

En la web, abre **Historial de viajes**. En **+ Más filtros** también puedes indicar las fechas. Pulsa **Cargar más viajes** antes de exportar si necesitas viajes anteriores.

El archivo solo incluye los viajes del historial que ya cargaste con esos filtros. Los encabezados están en español. El archivo contiene direcciones. Revisa a quién se lo envías.
