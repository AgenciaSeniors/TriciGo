---
{
  "title": "Check who will receive a notice and review the send history",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-notifications"
  ],
  "screens": [
    "apps/admin/src/app/notifications/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Under **Contenido**, open **Notificaciones push**. Check **Envíos del panel** to avoid duplicates. It shows up to 50 recent records of manually sent notices.
2. Select **Nuevo aviso**. Under **Audiencia**, choose **Todos**, **Pasajeros**, **Conductores** or **Usuario específico**. Fill in **Título** and **Cuerpo** without including private details.
3. For one person, search by name or phone under **Elegir usuario**. Check both details and select the correct row. Editing or emptying the search field clears the selection. Even if you type the same name, check the phone number and select the row again. **Enviar push** starts an individual send without another confirmation. If unsure, choose **Cancelar** and start over.
4. For a group, **Enviar push** opens a preview. Check the text, group and estimated reach. A zero count blocks sending. If the count fails, the panel still allows you to proceed. If unsure, choose **No enviar**. Once confirmed, the send cannot be undone.

**Enviados** counts device notifications accepted by the notification service. One person may have several devices. **Historial de notificaciones** shows notices saved in the app and their read status. Neither figure confirms receipt on a phone.

If you see "Enviadas 0" after an individual send, the notice reached no phone. If the person does not have notifications on, they will see it when they open the app. If they turned off promotions and offers in their app, it does not reach them at all. When it matters, use another way.

If a send stops partway through, avoid repeating it. Some people could receive the same message twice. In the history section, **Reintentar** reloads the records.
