---
{
  "title": "Revisar el nivel de una cuenta y los requisitos para subir",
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

1. Abre **Usuarios** y selecciona la cuenta.
2. En **Estadísticas**, compara **Nivel actual** con **Viajes completados**. Se suman los viajes de esa cuenta como pasajero y como conductor.
3. Para consultar los mínimos de viajes de cada nivel, abre **Ajustes** y después **Configuración de plataforma**. Si el nivel es más alto de lo que esperabas, recuerda que el cálculo automático conserva un nivel superior ya obtenido.

Solo un superadministrador puede guardar cambios. Para corregir una sola cuenta, vuelve a su ficha, elige el nivel en **Cambiar nivel**, pulsa **Guardar** y revisa el cambio antes de confirmar. Comprueba que aparezca **Nivel actualizado**. Si falla, vuelve a consultar la ficha. Si le pones un nivel más bajo que el que le toca por sus viajes, volverá a subir con su próximo viaje completado.

Cambiar un mínimo en la configuración afecta al cálculo de niveles de toda la plataforma. Para corregir una cuenta, usa su ficha.
