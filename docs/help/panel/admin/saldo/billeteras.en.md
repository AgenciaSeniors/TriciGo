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

1. Open **Wallets**. The page shows the **Ledger**. Filter by type, status and dates: **From** and **To** include both selected days in Havana time.
2. For **Reference**, enter the full identifier of the linked operation. The table abbreviates it. **Export CSV** includes only the current page. Use **Clear filters** to remove the criteria.
3. For a card recharge, open **Receipts**. Enter part of the TG- number or payment identifier and click **Search**. If **PDF** is disabled, refresh the list later. The file can still be in preparation after a recharge succeeds.

Card recharges are credited automatically once the payment is confirmed, so there are no requests to approve. The amount totals exclude test accounts, although marked test rows can appear. If you see **Total unavailable**, narrow the search before interpreting the amounts.
