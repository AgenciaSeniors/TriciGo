---
{
  "title": "Distinguish driver signups, recent activity and first rides",
  "date": "2026-12-18",
  "audience": "panel/marketing",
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

1. In **Conductores**, choose **Registrados en los últimos 7 días** and **Sin ningún viaje**. This shows recent profiles with no completed rides. To see who has driven, switch the second filter to **Con al menos un viaje**.
2. Open a record and compare **Alta**, **Última vez en línea** and **Viajes completados**. Under **Documentos** you can check each file's status. Marketing cannot open the files or approve applications.
3. In **Registros incompletos**, compare **Sin ningún documento** and **Con documentos a medias**. Searching by name or phone narrows the list. The figures at the top still cover the original group.

In **Cancelaciones de conductores**, choose the period and check **Motivos**. You can inspect cancellations but cannot mark reviews or lift pauses. You also cannot log contacts from the incomplete signup list.
