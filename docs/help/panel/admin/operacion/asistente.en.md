---
{
  "title": "Review and adjust the drivers' assistant",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "driver-assistant"
  ],
  "screens": [
    "apps/admin/src/app/assistant/page.tsx"
  ]
}
---

1. In **Assistant**, choose the period. At the top you see how many questions there were, how many actions the drivers confirmed, how many answers did not help and how many times it did not answer. The bar shows this month's spending and its cap.
2. Filter by **Did not help**, **Fixed answer** or **Did not answer**, or search by driver or by a word. Open a conversation: it looks the way the driver saw it, with the data of their account at that moment.
3. If an answer is wrong because the rule is missing or badly written, open **Help questions**, correct it in the three languages and press **Save**. It applies from the next question.

To turn it on or off or to change its limits, open **Settings** and then **Platform Configuration**. The keys start with `driver_assistant`. Only a super admin can save them. With `driver_assistant_mode` set to `test`, only test accounts see it.

**Fixed answer** means that the check did not let the assistant's text through and the driver saw a safe sentence with their data. If it happens again with the same question, that topic is usually missing from Help.

Conversations are deleted after 90 days and contain data of each driver's account. Do not copy them outside the panel.
