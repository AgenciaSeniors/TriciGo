---
{
  "title": "Review a business account separately from its drivers",
  "date": "2026-12-25",
  "audience": "panel/admin",
  "features": [
    "panel-businesses"
  ],
  "screens": [
    "apps/admin/src/app/businesses/page.tsx",
    "apps/admin/src/app/businesses/[id]/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Empresas**, choose **Pendientes** and open the company row. The newest requests appear first. The **Flota** badge can appear before the account is approved. When an approved company adds drivers, it does not go back to **Pendientes**: look for it in **Aprobadas** or **Todas**, where the number of drivers waiting for review appears next to its name.
2. Check the contact details and **Políticas**. In a pending request that is not from a fleet, **Datos de la solicitud** shows what the company wrote: sector, size, rides it expects per month, preferred payment and comments. Old requests do not have those details. If you see **Flota — conductores**, review the invitations as well. The controls in a driver row affect only that invitation. Give a reason of at least three characters when rejecting a fleet request or invitation.
3. Use the buttons at the top for the account decision. **Aprobar** submits immediately. To decline, click **Rechazar**, enter a reason of at least three characters in the dialog and confirm. Check the new status next to the company name.
4. For an approved account, **Suspender** opens a dialog that also asks for a reason of at least three characters. Above the reason it says what happens to its rides: the ones without a driver, scheduled ones too, are canceled and we tell whoever requested them; the ones that already have a driver go on and the company pays for them. For a suspended account, **Reactivar** restores approved status. If the fleet status changed during review, reopen the account before deciding.

The detail page shows up to 50 employees and 20 rides. The employee count covers the rows loaded.
