---
{
  "title": "Distinguish account level from passenger trips",
  "date": "2026-12-18",
  "audience": "panel/marketing",
  "features": [
    "levels"
  ],
  "screens": [
    "apps/admin/src/app/users/page.tsx",
    "apps/admin/src/app/users/[id]/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. In **Usuarios**, open the account details.
2. In **Datos**, check **Nivel**. The level counts completed rides as both a passenger and a driver on that account.
3. For passenger activity alone, look under **Viajes como pasajero** for **Completados**. If you see **No disponible**, retry before interpreting the result. A missing count can still mean the person took rides.

Marketing has a read-only view. Ask an administrator if you need to confirm the minimum ride count for a level.
