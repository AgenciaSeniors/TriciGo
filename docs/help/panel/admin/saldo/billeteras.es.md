---
{
  "title": "Revisar una recarga y localizar su comprobante",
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

1. Abre **Billeteras** y selecciona **Recargas pendientes**. Comprueba la persona, la fecha y el importe de la solicitud. **Aprobar** acredita el saldo al confirmar. Si eliges **Rechazar**, explica el motivo antes de confirmar. El motivo queda guardado en la solicitud; la persona no recibe ningún aviso del rechazo. Si cancelas o abres otra solicitud, el campo empieza en blanco. Espera el resultado antes de decidir sobre otra recarga.
2. Comprueba que la lista se actualice. Si falla la confirmación, vuelve a consultar la solicitud y el **Libro mayor** antes de repetir una acción. Filtra por tipo, estado y fechas de La Habana.
3. En **Referencia**, introduce el identificador completo de la operación vinculada. La tabla lo muestra abreviado. **Exportar CSV** incluye solo la página actual. Usa **Limpiar filtros** para retirar los criterios.
4. Para una recarga con tarjeta, abre **Comprobantes**. Introduce parte del número TG- o del identificador del pago y pulsa **Buscar**. Si **PDF** está deshabilitado, actualiza la lista más tarde. La preparación del archivo es independiente del estado de la recarga.

Los importes acumulados excluyen las cuentas de prueba, aunque sus filas pueden aparecer marcadas. Si aparece **Total no disponible**, acota la búsqueda antes de interpretar los importes.
