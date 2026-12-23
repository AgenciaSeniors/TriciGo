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

1. In **Usuarios**, open the account details. The panel labels are in Spanish.
2. In **Datos**, check **Nivel**. The level counts completed rides as both a passenger and a driver on that account.
3. For passenger activity alone, look under **Viajes como pasajero** for **Completados**. If you see **No disponible**, retry before interpreting the result. A missing count can still mean the person took rides.

Marketing has a read-only view. Ask an administrator if you need to confirm the minimum ride count for a level.
