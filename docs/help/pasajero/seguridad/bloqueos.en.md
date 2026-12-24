---
{
  "title": "Block or unblock a driver",
  "date": "2026-12-18",
  "audience": "pasajero",
  "features": [
    "blocked-users"
  ],
  "screens": [
    "apps/client/app/profile/blocked-users.tsx",
    "apps/web/src/app/profile/blocked-users/page.tsx",
    "apps/client/app/ride/[id].tsx",
    "apps/web/src/app/rides/[id]/page.tsx"
  ]
}
---

Open a completed trip that lists the driver. Select **Block driver** and confirm. On the web, you can also do this for a canceled or disputed trip if it still lists the driver. Blocking helps prevent future matches with this person.

To review your list, open **Profile**, then **Settings** and **Blocked users**. On the web, **Blocked users** is directly under **Profile**.

To remove a block, select **Unblock** next to the name and confirm. You can only remove blocks you placed. If the list fails to load, try again before assuming it is empty.
