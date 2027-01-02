---
{
  "title": "Check who will receive a campaign and when you can cancel it",
  "date": "2026-12-23",
  "audience": "panel/admin",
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

1. In **Crecimiento**, open **Segmentos** to check the passenger group. Choose the group and select **Ver usuarios**. The table shows **Correo confirmado**. To know who accepts news, select **Exportar CSV**: the file has the **Acepta novedades** column. Having a confirmed email does not mean the person agreed to receive news.
2. In **Campañas**, find the name and review **Segmento**, **Canal**, **Estado** and **Programada para**. The list you checked is a snapshot. The system recalculates the group at send time. For a driver campaign, the passenger list cannot tell you how many drivers it will reach.
3. To stop a campaign marked **Programada**, verify its name and message title on the same row before selecting **Cancelar**. As an administrator, you can also cancel someone else's campaign. Choose **Sí, cancelar campaña** only if appropriate and check that the status changes to **Cancelada**.

Once sending starts, you cannot stop it here. Check the status and **Enviados**. This figure does not tell you how many people read the message.

**Código promocional (opcional)** lists only public, approved and active codes that can be used at the time of sending. The system checks the code again when you save and right before it sends. If the code no longer applies, the campaign goes out through no channel and the list shows **Falló** with the reason. While the campaign is scheduled, that code cannot be deleted. The code appears only in the email: for a push campaign, write it in the message.

**Por provincia de recogida** groups passengers by the province where they requested their most recent ride. It may not be where they live. **Desconocida (sin pedidos)** covers people who never requested a ride and the few whose request was outside the 16 provinces.
