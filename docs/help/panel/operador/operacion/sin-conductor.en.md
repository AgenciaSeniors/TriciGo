---
{
  "title": "Use WhatsApp to contact a rider who found no driver",
  "date": "2026-12-19",
  "audience": "panel/operador",
  "features": [
    "panel-missed"
  ],
  "screens": [
    "apps/admin/src/app/missed-rides/page.tsx"
  ]
}
---

1. Open **Riders with no driver** and select **To contact**. The list starts with the last 30 days. Choose 90 days or **All** for an older request.
2. Check the rider’s name and phone, then the date and route under **Last request with no driver**. Review **Status**. A rider still awaiting contact may already have an automatic coupon.
3. When you are ready, select **Write on WhatsApp**. The panel records the contact and may grant the coupon at this point. Review the message in WhatsApp and send it there. If the browser blocks the tab, select **Open WhatsApp**.

## If something changes

- If the check fails, select **Reload the coupon**. This also refreshes the rider list. An error leaves the status of the coupon unknown. Wait for the result before suggesting another discount.
- If the button is disabled, check whether the rider lacks a confirmed phone number or has already taken another ride. If the request changed, review the updated row before continuing.
- If the draft contains no discount, leave it out. Each confirmed phone number can receive only one coupon. Ask an admin if a new promotion is needed.
- **Contacted** shows who recorded the contact and when. Before selecting **Write again**, check WhatsApp to see whether the previous message was sent. Preparing a new message records another contact.
