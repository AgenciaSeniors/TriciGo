---
{
  "title": "Check the recipient of an individual notice",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-notifications"
  ],
  "screens": [
    "apps/admin/src/app/notifications/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

As an operator you can send a notice to one person and review the manual send history. Administrators handle group notices and access to users’ inboxes.

1. Under **Contenido**, open **Notificaciones push**. Check **Envíos del panel** to see whether the team already sent the notice. The list shows up to 50 recent records.
2. Select **Nuevo aviso**. The only **Audiencia** option is **Usuario específico**. Under **Elegir usuario**, enter at least two characters of the name or phone number. Check the name and number before selecting the row.
3. Editing or emptying the search field clears the selection. Even if you type the same name, check the phone number and select the row again. If unsure, choose **Cancelar** and start over.
4. Fill in **Título** and **Cuerpo** without including private details. Check the recipient and message before selecting **Enviar push**. Sending starts immediately, without another confirmation.

**Enviados** counts notifications accepted for devices. One person can have several devices. The count cannot confirm that they read the notice.

If you see "Enviadas 0", the notice reached no phone. If the person does not have notifications on, they will see it when they open the app. If they turned off promotions and offers in their app, it does not reach them at all. When it matters, use another way.

 If the history fails to load, **Reintentar** reloads it. If a record is missing or a send was interrupted, check with the team before sending again to avoid duplicates.
