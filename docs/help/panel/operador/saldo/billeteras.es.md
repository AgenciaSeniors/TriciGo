---
{
  "title": "Localizar un movimiento o un comprobante de recarga",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-wallet"
  ],
  "screens": [
    "apps/admin/src/app/wallet/page.tsx",
    "apps/admin/src/app/wallet/receipts/page.tsx"
  ]
}
---

1. Abre **Billeteras**. La página abre en la lista de movimientos. Elige tipo, estado y fechas. **Desde** y **Hasta** incluyen los días elegidos, según la hora de La Habana.
2. Si conoces la **Referencia**, escribe el identificador completo con sus guiones. El fragmento que aparece en la fila está abreviado. Si se marca un error, corrige el valor o usa **Limpiar filtros**. **Exportar CSV** solo incluye la página visible.
3. Para una recarga con tarjeta, abre **Comprobantes**. Escribe parte del número TG- o del identificador del pago y pulsa **Buscar**. Comprueba la fecha, el cargo y el saldo acreditado. **PDF** abre el archivo en otra pestaña cuando está disponible.

El comprobante aparece cuando su PDF ya está listo, normalmente unos segundos después de acreditarse la recarga. Si todavía no lo ves, actualiza la lista más tarde: eso por sí solo no indica que el cobro haya fallado. Si **PDF** está deshabilitado, es una recarga antigua que no tiene archivo. Las recargas de empresas no generan comprobante. Las recargas con tarjeta se acreditan solas cuando se confirma el pago: no hay solicitudes que aprobar ni rechazar.
