---
{
  "title": "Approve a driver and review their cancellations",
  "date": "2026-12-23",
  "audience": "panel/admin",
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

1. In **Gente**, open **Conductores**. Search by name, phone or plate. **Registro sin terminar** means the person has not sent the application yet: open their row to see what is missing, or go to **Registros incompletos** to write to them on WhatsApp. **En revisión** means they sent it and it is waiting for your decision.
2. In the record, open each file under **Documentos**. The required ones depend on the type of vehicle. If a file is right, select **Verificar**. If not, select **Rechazar**, choose the reasons and select **Confirmar rechazo**: the driver gets a notice with what to correct.
3. **Aprobar** turns on when all the required ones are verified. Until then, the text under the button says how many are done. To reject the whole application, open **Más acciones**, choose **Rechazar** and write the reason.

The first approval also pays the driver's bonus. The message you see when you approve says whether it worked: add it by hand only if that message asks for it.

If the record says the contract could not be read, select **Reintentar**. You can keep checking the rest of the profile. Wait until it finishes before you conclude that the contract is missing.

## Review cancellations

1. In **Cancelaciones de conductores**, choose 7, 30 or 90 days. Select a reason under **Motivos** or a name under **Conductores que más cancelan**.
2. Everything about the case is in its row: the reason, what the driver wrote, the moment and the outcome. If you click the name, the driver's record opens, which does not show their cancellations.
3. **Marcar revisada** only records that someone looked at the case. **Quitar pausa** ends the pause right away, without asking you to confirm, and the driver gets offers again.

The figures at the top cover the whole period. The reason and driver filters change the list, which shows up to 200 records.
