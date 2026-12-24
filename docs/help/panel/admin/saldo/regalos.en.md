---
{
  "title": "Check whether a gift was reversed",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-gifts"
  ],
  "screens": [
    "apps/admin/src/app/wallet/gifts/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Under **Gente**, open **Regalos** and select **Todos** (all). Match the sender, recipient, amount and date under **De**, **Para**, **Monto** and **Fecha**. Widen the window if columns are missing. Dates are in Cuba time. **Plataforma** in the sender column means TriciGo sent the gift.
2. The **Regalos** tab shows gifts that have not been reversed. To check a reversal, select **Revertidos** and compare **Tipo** (type) with **Estado** (status).
3. The original gift shows **Regalo** and **Revertido**. The **Reversión** row shows the same amount moving in the opposite direction. A dash (—) in **Estado** means that row has no reversal mark.
4. One reversal can appear as two rows in the **Revertidos** tab and count once in the **Revertidos** card above. The **Todos los regalos** summary covers all pages and stays the same when you switch tabs. **Volumen activo** adds up gifts that have not been reversed.

**Total no disponible** means the figure is unknown. If the list fails to load, select **Reintentar**.

The filters are enough to check the history. Avoid **Enviar regalo** (send gift), **Revertir** (reverse) and the options to freeze or unfreeze the sender. These actions change a balance or access to the wallet.
