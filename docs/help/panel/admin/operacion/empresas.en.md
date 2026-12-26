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
2. Check the contact details and **Políticas**. In a pending request that is not from a fleet, **Datos de la solicitud** shows what the company wrote: sector, size, rides it expects per month, preferred payment and comments. Old requests do not have those details. If you see **Conductores de la flota**, review the invitations as well. The controls in a driver row affect only that invitation. Give a reason of at least three characters when rejecting a fleet request or invitation.
3. Use the buttons at the top for the account decision. **Aprobar** submits immediately. To decline, click **Rechazar**, enter a reason of at least three characters in the dialog and confirm. Check the new status next to the company name. For a company without a fleet, note down what you need first: deciding erases **Datos de la solicitud**. Rejecting also erases the phone and the email, and it cannot be undone. The page keeps the name, the tax ID, the decision, its date and who made it.
   Each request is decided only once. A rejected company cannot be approved later: it has to send another request. If somebody else decided while you had the page open, the panel takes away the contact and the buttons and reads the account again. It does the same if the connection drops while you decide, to show whether the decision was saved. If it cannot read it, it says so and shows **Reintentar**.
4. For an approved account, **Suspender** opens a dialog that also asks for a reason of at least three characters. Above the reason it says what happens to its rides: the ones without a driver, scheduled ones too, are canceled and we tell whoever requested them; the ones that already have a driver go on and the company pays for them. For a suspended account, **Reactivar** restores approved status. If the fleet status changed during review, reopen the account before deciding.

In the list, **Borrado** in the **Contacto** column means that the company lost its phone and email when it was rejected. A dash means that the account has neither. If it only has an email, the email appears.

The detail page shows up to 50 employees and 20 rides. The employee count covers the rows loaded.
