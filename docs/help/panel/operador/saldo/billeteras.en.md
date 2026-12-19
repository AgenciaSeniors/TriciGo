---
{
  "title": "Find a wallet entry or card receipt",
  "date": "2026-12-18",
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

1. In **Wallets**, check whether the request is still under **Pending recharges**. Open **Ledger** to find transactions. Choose the type, status and dates. **From** and **To** include both selected days in Havana time.
2. If you have the **Reference**, enter the full identifier with hyphens. The row shows an abbreviated value. If you see a validation error, correct the value or use **Clear filters**. **Export CSV** includes only the current page.
3. For a card recharge, open **Receipts**. Enter part of the TG- number or payment identifier and click **Search**. Check the date, charge and credit. **PDF** opens the document in a new tab when available.

If the PDF is pending, refresh the list later. A pending file alone does not mean that payment failed. Ask an administrator to handle any recharge approval or rejection.
