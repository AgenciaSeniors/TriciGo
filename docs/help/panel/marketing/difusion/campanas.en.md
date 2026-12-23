---
{
  "title": "Choose a segment and review a campaign before scheduling",
  "date": "2026-12-23",
  "audience": "panel/marketing",
  "features": [
    "panel-campaigns"
  ],
  "screens": [
    "apps/admin/src/app/campaigns/page.tsx",
    "apps/admin/src/app/segments/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. In **Segmentos**, distinguish **Inactivos**, which includes people who have never requested a ride, from **Viajaron, +30 días sin pedir**, which requires a previous ride. This list covers passengers. You can prepare a campaign without exporting it.
2. In **Campañas**, open **Nueva campaña**. Enter the internal name under **Nombre**. Choose **Audiencia** first, then **Segmento**. If you switch from **Pasajeros** to **Conductores** with a passenger-only segment selected, the group changes to **Todos**. Check the selection before continuing.
3. Choose **Canal**. Only people who agreed to receive updates can receive email at a confirmed address. Fill in **Título del mensaje** and **Cuerpo**.
4. **Enviar ahora** is checked by default. To schedule delivery, clear it and choose a future date and time under **Programar para (hora de Cuba)**. Select **Programar** to review the message, time, group and estimated audience size. If anything is missing or looks wrong, choose **Volver**. If everything is right, select **Programar** again in that dialog. The campaign appears in the list as **Programada**.

To finish the review without scheduling anything, return to the form without confirming. The system recalculates the group at send time. With a marketing account, you can cancel only your own scheduled campaigns before sending begins.

Leave **Código promocional (opcional)** empty. The offer may become unavailable before delivery. **Por provincia** in Segmentos and **Por ciudad** in Campañas both use a city. Do not rely on this selection to reach a whole province.
