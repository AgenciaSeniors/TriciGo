---
{
  "title": "Consultar lo que ganaste en un viaje",
  "date": "2026-12-23",
  "audience": "conductor",
  "features": [
    "ride-history"
  ],
  "screens": [
    "apps/driver/app/(tabs)/trips.tsx",
    "apps/driver/app/trip/[id].tsx"
  ]
}
---

1. Abre **Mis viajes**. Al entrar, **Completado** incluye también los viajes **En disputa**. Si buscas un viaje cancelado, elige **Todos** o **Cancelado** en **Filtros**.
2. Para ver los envíos que hiciste en bicicleta, elige **Bicicleta** en **Tipo de servicio**.
3. En la lista, cada viaje cobrado muestra **Ganaste**, que es lo que te queda después de descontar la comisión y sumar la propina, si la hubo. También muestra **Cobrado al cliente**. Toca el viaje para ver el detalle, con la **Tarifa total**, la comisión y **Te quedas con**. Si hubo una promoción, **Te quedas con** suma también el **Subsidio de la promoción**.
4. Para guardar la lista en un archivo, toca antes **Cargar más** hasta ver los viajes que necesitas. Si los siguientes no cargan, los que ya ves se quedan: toca **Reintentar** debajo. Después toca el icono de descarga (**Exportar CSV**) y elige dónde guardarlo. Con la lista vacía, el icono no aparece.

El archivo incluye solo los viajes cargados. Los encabezados están en español. **Tarifa CUP** y **Tarifa TriciCoin** corresponden al mismo viaje: no sumes los importes. Esas columnas no incluyen la propina ni descuentan la comisión. El archivo contiene direcciones, así que compártelo solo con quien corresponda.
