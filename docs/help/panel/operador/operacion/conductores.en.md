---
{
  "title": "Find out why a driver gets no offers or approve the application",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-drivers"
  ],
  "screens": [
    "apps/admin/src/app/drivers/page.tsx",
    "apps/admin/src/app/drivers/[id]/page.tsx",
    "apps/admin/src/app/incomplete-drivers/page.tsx",
    "apps/admin/src/app/driver-cancellations/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Conductores** and search by phone or plate. If you see **Registro sin terminar**, the person has not sent the application yet and that is why they get no offers. Open their row and look at **Documentos**: **Sin foto** means it is missing, **Pendiente de revisión** means nobody has reviewed it and **Rechazado** means they have to upload it again.
2. If the status is **Aprobado**, clear the other filters and try **En línea ahora**. This filter needs a recent signal from the app. **Conectado en los últimos 7 días** also includes people who have gone offline since then.
3. In the same row, **En descanso** means the driver paused the shift. **Solo mensajería** means the driver gets no passenger rides. In their record, under **Vehículos**, there must be one that is **Aprobado** and marked **Con este trabaja**.
4. In **Cancelaciones de conductores**, the most recent ones are first. If the person is in **Conductores que más cancelan**, click the name to see only theirs. "Sin ofertas hasta" with a date and a time means the pause is still on. "Pausa de" and a number of minutes means it is over.

A cancellation alone does not prove that there is a pause. **Marcar revisada** only records the review. **Quitar pausa** ends the pause right away, without asking you to confirm, and the driver gets offers again. Do not use either one as a test.

## Approve a driver

1. In their record, open each file under **Documentos**. The required ones depend on the type of vehicle. If a file is right, select **Verificar**. If not, select **Rechazar**, choose the reasons and select **Confirmar rechazo**: the driver gets a notice with what to correct.
2. **Aprobar** turns on when all the required ones are verified. Until then, the text under the button says how many are done. To reject the whole application, open **Más acciones**, choose **Rechazar** and write the reason.

The first approval also pays the driver's bonus. The message you see when you approve says whether it worked. If it asks for the bonus to be added by hand, or if a balance has to be adjusted, pass it to an administrator.
