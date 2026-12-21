---
{
  "title": "Comprobar cuánto pagaste por un viaje y encontrar tus recibos",
  "date": "2026-12-21",
  "audience": "pasajero",
  "features": [
    "wallet"
  ],
  "screens": [
    "apps/client/app/(tabs)/wallet.tsx",
    "apps/web/src/app/wallet/page.tsx",
    "apps/web/src/app/wallet/receipts/page.tsx"
  ]
}
---

1. En la app de pasajero, abre **TriciCoin**. Comprueba el saldo disponible. Si aparece una cantidad en **Retenido**, esa parte del saldo está reservada y por ahora no puedes gastarla.
2. Elige **Viajes** y busca el movimiento por fecha e importe. Si tiene un enlace, tócalo para ver el viaje. Si solo pagaste una parte del viaje con TriciCoin, el movimiento muestra tu parte y puede indicar también la tarifa total.
3. Para buscar una recarga, elige **Recargas**. Toca **Comprobante** junto al movimiento si el documento ya está listo. Vuelve a **Todos** para quitar el filtro.

Si pagaste todo el viaje en efectivo, búscalo en **Mis viajes**. El filtro **Viajes** de la billetera incluye tanto los pagos con TriciCoin como las retenciones y sus liberaciones.

Si el saldo cambió y no ves el movimiento, revisa la conexión. En la app, elige **Todos** y desliza hacia abajo para actualizar la lista. Si aparece **Reintentar**, tócalo para volver a cargar el historial. Si aún no puedes confirmar el pago, consulta a soporte en **Perfil** → **Ayuda** antes de volver a pagar.

En [la billetera de la web](https://tricigo.com/wallet), inicia sesión con la misma cuenta. Elige **Ver recibos →** y luego **Descargar PDF** junto a la recarga. Si el documento sigue en preparación, vuelve más tarde.
