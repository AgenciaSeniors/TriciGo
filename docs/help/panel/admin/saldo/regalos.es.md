---
{
  "title": "Comprobar si un regalo se revirtió",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-gifts"
  ],
  "screens": [
    "apps/admin/src/app/wallet/gifts/page.tsx"
  ]
}
---

1. En **Gente**, abre **Regalos** y elige **Todos**. Busca el movimiento por **De**, **Para**, **Monto** y **Fecha**. Si faltan columnas, amplía la ventana. La fecha usa la hora de Cuba. Si dice **Plataforma** en **De**, el regalo salió de TriciGo.
2. La pestaña **Regalos** muestra los regalos sin revertir. Para comprobar una devolución, elige **Revertidos** y compara **Tipo** con **Estado**.
3. En el regalo original verás **Regalo** y **Revertido**. La fila de **Reversión** muestra el mismo monto en sentido contrario. Una raya (—) en **Estado** indica que esa fila no tiene una marca de reversión.
4. Una sola devolución puede ocupar dos filas en la pestaña **Revertidos** y sumar una sola unidad al indicador **Revertidos** de arriba. El resumen **Todos los regalos** abarca todas las páginas y se mantiene al cambiar de pestaña. **Volumen activo** suma los regalos sin revertir.

Si aparece **Total no disponible**, la cifra se desconoce. Si falla la carga de la lista, usa **Reintentar**.

Para consultar el historial basta con los filtros. Evita **Enviar regalo**, **Revertir** y las opciones de congelar o descongelar al emisor. Son operaciones que cambian el saldo o el uso de la billetera.
