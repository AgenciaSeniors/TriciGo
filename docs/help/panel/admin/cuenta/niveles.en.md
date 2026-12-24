---
{
  "title": "Review an account’s level and the requirements to move up",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "levels"
  ],
  "screens": [
    "apps/admin/src/app/users/page.tsx",
    "apps/admin/src/app/users/[id]/page.tsx",
    "apps/admin/src/app/settings/platform-config/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Usuarios** and select the account.
2. In **Estadísticas**, compare **Nivel actual** with **Viajes completados**. The count includes completed rides as both a rider and a driver on that account.
3. To check the minimum trip counts for each level, open **Ajustes** and then **Configuración de plataforma**. If a level is higher than you expected, remember that the automatic calculation preserves a higher level already reached.

Only a super admin can save changes. To correct one account, return to its details, choose the level under **Cambiar nivel**, select **Guardar** and check the change before confirming. Look for **Nivel actualizado**. If the save fails, reopen the account details. If you set a level lower than the one their rides give them, it goes back up with their next completed ride.

Changing a minimum in platform settings affects level calculations across the platform. Use the account details for individual corrections.
