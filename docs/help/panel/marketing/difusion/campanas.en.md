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

**Código promocional (opcional)** lists only public, approved and active codes that can be used at the time of sending. The system checks the code again when you save and right before it sends. If the code no longer applies, the campaign goes out through no channel and the list shows **Falló** with the reason. While the campaign is scheduled, that code cannot be deleted. The code appears only in the email: for a push campaign, write it in the message.

**Por provincia de recogida** groups passengers by the province where they requested their most recent ride. It may not be where they live. **Desconocida (sin pedidos)** covers people who never requested a ride and the few whose request was outside the 16 provinces.
