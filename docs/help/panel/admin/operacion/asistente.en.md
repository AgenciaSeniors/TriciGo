---
{
  "title": "Review and adjust the drivers' assistant",
  "date": "2026-12-24",
  "audience": "panel/admin",
  "features": [
    "driver-assistant",
    "rider-assistant"
  ],
  "screens": [
    "apps/admin/src/app/assistant/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

At the top you choose the app: **Conductores** (drivers) or **Pasajeros** (passengers). Each one has its own assistant, with its conversations, its numbers and its spending cap; what follows applies to both.

1. In **Asistente**, choose the period. At the top you see how many questions there were, how many actions the drivers confirmed, how many answers did not help and how many times it did not answer. The bar shows this month's spending and its cap.
2. Filter by **No sirvió**, **No supo contestar** or **No contestó**, or search by driver or by a word. Open a conversation: it looks the way the driver saw it, with the data of their account at that moment.
3. If an answer is wrong because the rule is missing or badly written, open **Preguntas de Ayuda**, correct it in the three languages and press **Guardar**. It applies from the next question.

To turn it on or off or to change its limits, open **Ajustes** and then **Configuración de plataforma**. The keys start with `driver_assistant`, and the ones of the passengers' assistant with `rider_assistant`. Only a super admin can save them. With `driver_assistant_mode` set to `test`, only test accounts see it. After you turn it on, the app starts to offer it when the provider answers, 10 minutes later at most. If the notice stays on this page, the key of the provider is missing or does not work.

**No supo contestar** means that no published sentence answered the question: the assistant said so and offered a person. It does not make up text: it answers with sentences from the Help questions, the guides and the driver's account. If it happens again with the same question, that topic is missing from Help.

Conversations are deleted after 90 days and contain data of each driver's account. Do not copy them outside the panel.
