---
{
  "title": "Check a service fare and the exchange rate",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-pricing"
  ],
  "screens": [
    "apps/admin/src/app/settings/exchange-rate/page.tsx",
    "apps/admin/src/app/settings/pricing/page.tsx",
    "apps/admin/src/app/settings/service-types/page.tsx"
  ]
}
---

1. In **Settings**, open **Service types**. Find the service and check **Status** and **Passengers**. **Edit** opens a window with its prices: an empty field or one with decimals is not saved. **Deactivate** asks first: nobody can request that vehicle, and rides already requested cannot be accepted or charged until you turn it back on. If bicycle delivery shows **Follows the moto price**, check the motorcycle fares too.
2. Return to **Settings** and open **Pricing rules**. Select the service. In the table, check **Zone**, **Time Window**, any listed days and **Active**. Compare the base fare, per-kilometre rate, per-minute rate and minimum in the same row.
3. The **Pricing matrix** summarizes tricycles, motorcycles and cars. It uses a page of rules without the service filter. If you see a dash (—) or a different price, look up the rule in the table and check the other pages. The matrix may show a rule from another zone.
4. In **Settings**, open **Exchange rate**. **Current rate** shows how many CUP equal one US dollar. Check **Source** and **Updated**. **Stale** means the reading is more than 24 hours old. Check **Rate history** and reload the page before relying on that figure.

Prices keep a reference value in US dollars, so their CUP equivalent can change. Only a super admin can save changes to service types and pricing rules. When checking the rate, avoid **Set rate**. Confirming a change affects new rides and top-ups.
