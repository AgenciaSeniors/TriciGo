---
{
  "title": "Check a passenger account when access fails",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-customers"
  ],
  "screens": [
    "apps/admin/src/app/users/page.tsx",
    "apps/admin/src/app/users/[id]/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Usuarios** and search by phone, name or email under **Todos**. If there are several matches, check **Rol** and **Registrado** before you open the row. Widen the window if the date is missing.
2. In **Estado**, tell **Bloqueado** from **Activo**. If the account is blocked, open the record: the red notice and the **Bloqueos y decisiones** section say who blocked it, when and why. To give access back, select **Desbloquear usuario** and write the reason.
3. If the account is active, check whether the problem is about driving. When **Ver ficha de conductor** appears, check that profile too.
4. Compare **Información personal** with the case. To check recent activity, look at the rides in the record. Under **Estadísticas**, **Total gastado** always says **No disponible** because the panel does not calculate it.

Blocking also asks for a reason. If the person has requested a ride, that ride stays open. To cancel it, tick **Cancelar también el viaje que pidió. Se cancela sin cobro.** Do not block an account to test access.

A super administrator handles staff blocks and level changes. Ask an administrator to look at any balance adjustment.
