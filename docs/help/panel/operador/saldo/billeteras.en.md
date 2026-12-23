---
{
  "title": "Find a wallet entry or card receipt",
  "date": "2026-12-19",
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

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Billeteras**. The page opens on the list of movements. Choose the type, status and dates. **Desde** and **Hasta** include both selected days in Havana time.
2. If you have the **Referencia**, enter the full identifier with hyphens. The row shows an abbreviated value. If you see a validation error, correct the value or use **Limpiar filtros**. **Exportar CSV** includes only the current page.
3. For a card recharge, open **Comprobantes**. Enter part of the TG- number or payment identifier and click **Buscar**. Check the date, charge and credit. **PDF** opens the document in a new tab when available.

If the PDF is pending, refresh the list later. A pending file alone does not mean that payment failed. Card recharges are credited automatically once the payment is confirmed: there are no requests to approve or reject.
