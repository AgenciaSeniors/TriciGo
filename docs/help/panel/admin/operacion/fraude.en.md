---
{
  "title": "Verify a fraud alert and check that it was resolved",
  "date": "2026-12-19",
  "audience": "panel/admin",
  "features": [
    "panel-fraud"
  ],
  "screens": [
    "apps/admin/src/app/fraud/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Antifraude** and choose **Sin resolver**. Wait for the table. Each filter returns up to 100 alerts, newest first. The counter includes only pending alerts in that list.
2. Check the person, **Tipo**, **Severidad** and **Fecha**. Widen the window if the date is hidden. Read **Detalles** and expand **Datos de la alerta** if available. A truncation warning means you can see only part of the record.
3. Once you have finished reviewing a pending alert, click **Resolver** in its row. You can summarize what you checked in **Nota de resolución**. Read the note again before clicking **Marcar como resuelto**.
4. Wait for confirmation and check that the row leaves **Sin resolver**. In **Todas**, the alert appears as **Resuelto** if it is still among the latest 100. Resolving an alert leaves the account balance and access unchanged.

The counter is hidden while the table loads or if the request fails. If you see an error, click **Reintentar**. If **Todas** shows 100 alerts and none are pending, the counter is hidden too. Open **Sin resolver** to check for older alerts. Ask another team member to review alerts about your own account.
