---
{
  "title": "Revisar el libro mayor y localizar un comprobante",
  "date": "2026-12-19",
  "audience": "panel/admin",
  "features": [
    "panel-wallet"
  ],
  "screens": [
    "apps/admin/src/app/wallet/page.tsx",
    "apps/admin/src/app/wallet/receipts/page.tsx"
  ]
}
---

1. Abre **Billeteras**. La página abre en la lista de movimientos. Filtra por tipo, estado y fechas. **Desde** y **Hasta** incluyen los días elegidos, según la hora de La Habana.
2. En **Referencia**, introduce el identificador completo de la operación vinculada. La tabla lo muestra abreviado. **Exportar CSV** incluye solo la página actual. Usa **Limpiar filtros** para retirar los criterios.
3. Para una recarga con tarjeta, abre **Comprobantes**. Introduce parte del número TG- o del identificador del pago y pulsa **Buscar**. Si **PDF** está deshabilitado, actualiza la lista más tarde. La preparación del archivo es independiente del estado de la recarga.

Las recargas con tarjeta se acreditan solas cuando se confirma el pago, así que no hay solicitudes que aprobar. Los importes acumulados excluyen las cuentas de prueba, aunque sus filas pueden aparecer marcadas. Si aparece **Total no disponible**, acota la búsqueda antes de interpretar los importes.
