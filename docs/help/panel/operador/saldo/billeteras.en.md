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

1. Open **Wallets**. The page shows the **Ledger**. Choose the type, status and dates. **From** and **To** include both selected days in Havana time.
2. If you have the **Reference**, enter the full identifier with hyphens. The row shows an abbreviated value. If you see a validation error, correct the value or use **Clear filters**. **Export CSV** includes only the current page.
3. For a card recharge, open **Receipts**. Enter part of the TG- number or payment identifier and click **Search**. Check the date, charge and credit. **PDF** opens the document in a new tab when available.

If the PDF is pending, refresh the list later. A pending file alone does not mean that payment failed. Card recharges are credited automatically once the payment is confirmed: there are no requests to approve or reject.
