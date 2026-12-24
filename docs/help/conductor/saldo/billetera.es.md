---
{
  "title": "Revisar el saldo del conductor y exportar los movimientos",
  "date": "2026-12-23",
  "audience": "conductor",
  "features": [
    "wallet"
  ],
  "screens": [
    "apps/driver/app/(tabs)/wallet.tsx",
    "apps/web/src/app/wallet/receipts/page.tsx"
  ]
}
---

1. Abre **TriciCoin** en la app de conductor. Aquí ves el saldo de tu actividad como conductor. Si aparece un importe en **Retenido**, esa cantidad está reservada.
2. En **Transacciones**, busca el viaje por fecha e importe. Toca el movimiento que dice **Comisión** para abrir el viaje. Aunque hayas cobrado en efectivo, verás un cargo por la comisión.
3. Para guardar una copia de tus movimientos, toca la flecha hacia abajo que está arriba a la derecha, en la línea del título. La app prepara un archivo CSV, que se abre como hoja de cálculo, con tus 1.000 movimientos más recientes como máximo. Contiene información sobre tus ingresos, así que guárdalo en privado.

Para abrir el recibo de una recarga, toca **Comprobante** si aparece junto al movimiento. También puedes entrar con la misma cuenta en [tus recibos de la web](https://tricigo.com/wallet/receipts) y elegir **Descargar PDF** cuando el documento esté listo.
