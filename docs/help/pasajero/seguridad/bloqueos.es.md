---
{
  "title": "Bloquear a un conductor o quitar el bloqueo",
  "date": "2026-12-18",
  "audience": "pasajero",
  "features": [
    "blocked-users"
  ],
  "screens": [
    "apps/client/app/profile/blocked-users.tsx",
    "apps/web/src/app/profile/blocked-users/page.tsx",
    "apps/client/app/ride/[id].tsx",
    "apps/web/src/app/rides/[id]/page.tsx"
  ]
}
---

Abre el detalle de un viaje completado donde figure el conductor. Toca **Bloquear conductor** y confirma. En la web, también puedes hacerlo en un viaje cancelado o en disputa si todavía aparece el conductor. El bloqueo sirve para evitar que te asignen nuevos viajes con esa persona.

Para revisar tus bloqueos, entra en **Perfil**, abre **Configuración** y elige **Usuarios bloqueados**. En la web, encontrarás **Usuarios bloqueados** directamente en **Perfil**.

Para quitar un bloqueo, toca **Desbloquear** junto al nombre y confirma. Solo puedes quitar los bloqueos que tú hiciste. Si la lista no carga, vuelve a intentarlo antes de dar por hecho que está vacía.
