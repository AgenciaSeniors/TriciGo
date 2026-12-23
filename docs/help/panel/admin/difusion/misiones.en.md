---
{
  "title": "Check when a quest starts and what it pays",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-quests"
  ],
  "screens": [
    "apps/admin/src/app/quests/page.tsx"
  ]
}
---

Quests are frozen: you can read them and turn off the ones still active, but you can't create a new one or turn one back on. Nothing pays the reward yet, so the amount shown on this screen does not guarantee the driver will be paid.

1. Under **Growth**, open **Quests** and select **All**. Look for the Spanish title. If the list fails to load, select **Retry**.
2. Read **Type** together with **Target**. For example, a **Trip count** target of 10 means the driver needs to complete 10 trips. **Reward** shows the amount in CUP.
3. Check both dates in **Period**. Widen the window if columns are missing. A quest that starts tomorrow can already appear as **Active** today.
4. Select **Active**, **Inactive** or **Expired** to filter the current page. If you see **No quests**, return to **All** and check the other pages. Each page loads up to 20 quests.

The last day counts in full, on Cuba time: the panel shows **Expired** from the next day. The driver app can stop listing the quest at 20:00 on that last day. Check the end date before replying to the driver.

**Deactivate** asks you to confirm, because for now you can't turn the quest back on. It stops showing in the driver app and each driver keeps their progress. If you see **That quest no longer exists**, someone deleted it meanwhile and the list refreshes by itself. Read the row to check a quest's status.
