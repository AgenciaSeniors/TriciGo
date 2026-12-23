---
{
  "title": "Check cities and operational zones",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-zones"
  ],
  "screens": [
    "apps/admin/src/app/settings/cities/page.tsx",
    "apps/admin/src/app/settings/zones/page.tsx"
  ]
}
---

Admins and super admins can view and change these tables under **Settings**.

1. Open **Active cities**. In **Cities**, check the name and **Status** on the row. The list can include inactive cities too.
2. Check **Bounds**. **Configured** means all four coordinates for the city's bounding box are present. To correct the name or **Timezone**, select **Edit** and then **Save**. Bounds are read-only here.
3. Return to **Settings** and open **Operational zones**. Check the **Type** before editing. You can change only the zone name and status here. This table has no controls for drawing boundaries or setting fares.

Changing the status always asks you to confirm and says what stops working. In **Cities**, select **Active** or **Inactive** on the row. In **Operational zones**, use **Activate** or **Deactivate**: a zone's minimum fare, if it has one, only applies while the zone is active. If you see an error, reload the page and check the status before you repeat the change.

Treat **Rides** as a guide. The count may be incomplete, and a failed ride lookup can also produce a zero.
