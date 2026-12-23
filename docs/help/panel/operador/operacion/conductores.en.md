---
{
  "title": "Check why a driver is not receiving offers",
  "date": "2026-12-19",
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

1. Open **Conductores** and search by phone or license plate. If you see **Registro sin terminar**, look up the same name in **Registros incompletos** and select **Ver ficha del conductor**. Check **Documentos** to distinguish a pending file from a rejected one.
2. If the status is **Aprobado**, clear other filters and try **En línea ahora**. This requires a recent signal from the app. **Conectado en los últimos 7 días** also includes people who have since gone offline.
3. In **Cancelaciones de conductores**, review the period and the driver's row. Check whether an offer pause is still in effect. A cancellation alone does not establish an active pause.

If the panel cannot read the contract, select **Reintentar**. You can still check the rest of the profile. Wait for the result before concluding that the contract is missing.

**Marcar revisada** records the review. **Quitar pausa** can also resume offers. Avoid using either option as a test. Refer any balance adjustment to an administrator.
