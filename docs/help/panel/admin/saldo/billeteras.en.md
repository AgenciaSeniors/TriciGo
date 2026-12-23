---
{
  "title": "Review the ledger and find a card receipt",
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

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Billeteras**. The page opens on the list of movements. Filter by type, status and dates. **Desde** and **Hasta** include both selected days in Havana time.
2. For **Referencia**, enter the full identifier of the linked operation. The table abbreviates it. **Exportar CSV** includes only the current page. Use **Limpiar filtros** to remove the criteria.
3. For a card recharge, open **Comprobantes**. Enter part of the TG- number or payment identifier and click **Buscar**. If **PDF** is disabled, refresh the list later. The file can still be in preparation after a recharge succeeds.

Card recharges are credited automatically once the payment is confirmed, so there are no requests to approve. The amount totals exclude test accounts, although marked test rows can appear. If you see **Total no disponible**, narrow the search before interpreting the amounts.
