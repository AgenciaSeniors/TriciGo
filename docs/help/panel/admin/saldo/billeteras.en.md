---
{
  "title": "Review a recharge request and find a card receipt",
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

1. Open **Wallets** and select **Pending recharges**. Check the person, date and amount. Confirming **Approve** credits the balance. If you choose **Reject**, explain why before confirming. The reason is stored on the request; the person gets no notice of the rejection. After you cancel or open a different request, the field starts blank. Wait for the result before handling another recharge.
2. Check that the list refreshes. If confirmation fails, check the request and the **Ledger** before repeating an action. Filter by type, status and Havana dates.
3. For **Reference**, enter the full identifier of the linked operation. The table abbreviates it. **Export CSV** includes only the current page. Use **Clear filters** to remove the criteria.
4. For a card recharge, open **Receipts**. Enter part of the TG- number or payment identifier and click **Search**. If **PDF** is disabled, refresh the list later. The file can still be in preparation after a recharge succeeds.

The amount totals exclude test accounts, although marked test rows can appear. If you see **Total unavailable**, narrow the search before interpreting the amounts.
