---
{
  "title": "Revisar el libro mayor y localizar un comprobante",
  "date": "2026-12-23",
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
3. Para una recarga con tarjeta, abre **Comprobantes**. Introduce parte del número TG- o del identificador del pago y pulsa **Buscar**. El comprobante aparece cuando su PDF ya está listo, normalmente unos segundos después de acreditarse la recarga. Si **PDF** está deshabilitado, es una recarga antigua que no tiene archivo. Las recargas de empresas no generan comprobante.

Las recargas con tarjeta se acreditan solas cuando se confirma el pago, así que no hay solicitudes que aprobar. En **Comprobantes**, los importes de arriba dejan fuera las cuentas de prueba, aunque sus filas aparecen marcadas. Si ahí ves **Total no disponible**, acota la búsqueda antes de interpretar los importes. En **Billeteras**, **TriciCoin en circulación** suma todas las billeteras activas, también las de prueba y las de la plataforma.
