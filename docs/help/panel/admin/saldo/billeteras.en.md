---
{
  "title": "Review the ledger and find a card receipt",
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

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Billeteras**. The page opens on the list of movements. Filter by type, status and dates. **Desde** and **Hasta** include both selected days in Havana time.
2. For **Referencia**, enter the full identifier of the linked operation. The table abbreviates it. **Exportar CSV** includes only the current page. Use **Limpiar filtros** to remove the criteria.
3. For a card top-up, open **Comprobantes**. Enter part of the TG- number or payment identifier and click **Buscar**. The receipt appears once its PDF is ready, usually a few seconds after the top-up is credited. If **PDF** is disabled, it is an old top-up that has no file. Company top-ups do not produce a receipt.

Card top-ups are credited automatically once the payment is confirmed, so there are no requests to approve. In **Comprobantes**, the amounts at the top leave out test accounts, although their rows appear marked. If you see **Total no disponible** there, narrow the search before interpreting the amounts. In **Billeteras**, **TriciCoin en circulación** adds up every active wallet, including test accounts and the platform's own.
