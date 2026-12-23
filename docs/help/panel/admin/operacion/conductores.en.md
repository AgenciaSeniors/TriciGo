---
{
  "title": "Review a driver application and cancellation history",
  "date": "2026-12-19",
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

1. In **Gente**, open **Conductores**. Search by name, phone or license plate. Distinguish **Registro sin terminar** from **En revisión**. If the application is missing, check **Registros incompletos** and choose **Ver ficha del conductor** on the matching row.
2. In the record, check **Documentos**. Requirements depend on the vehicle type. For first approval, check which items are verified. An uploaded photo may still be pending. If information is missing, reload the section before deciding.
3. In **Cancelaciones de conductores**, choose 7, 30 or 90 days. Select a reason under **Motivos** or a name under **Conductores que más cancelan**. Check the reason and time for each case in the table.

If the panel cannot read the contract, select **Reintentar**. You can still check the rest of the profile. Wait for the result before concluding that the contract is missing.

The top figures cover the entire period. Reason and driver filters change the list, which shows up to 200 records. **Marcar revisada** and **Quitar pausa** have different effects. Opening the record is enough to inspect a case.
