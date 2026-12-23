---
{
  "title": "Distinguir qué se puede consultar o cambiar en Ajustes",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-settings"
  ],
  "screens": [
    "apps/admin/src/app/settings/page.tsx",
    "apps/admin/src/app/settings/automation/page.tsx",
    "apps/admin/src/app/settings/experiments/page.tsx",
    "apps/admin/src/app/settings/feature-flags/page.tsx",
    "apps/admin/src/app/settings/platform-config/page.tsx"
  ]
}
---

En **Ajustes**, los administradores y superadministradores pueden abrir estas cuatro secciones. Solo los superadministradores pueden guardar cambios en las reglas, los interruptores de funciones y la configuración de plataforma.

- **Automatización** muestra las reglas de aprobación de conductores, resolución de fraude y cierre de incidentes. Comprueba el estado y la unidad de cada regla. El interruptor guarda el cambio al pulsarlo. Para cambiar un umbral, escribe un número mayor que cero y pulsa **Guardar** junto al campo.
- **Feature flags** permite consultar cada función por su clave y descripción. Si aparece **Sin efecto en las apps**, cambiar el interruptor no modifica su comportamiento. Antes de confirmar un cambio, revisa la clave y el alcance que muestra el aviso.
- **Configuración de plataforma** muestra los valores por clave. Cada fila editable tiene su propio botón **Guardar**. Si solo necesitas consultar un valor, evita cambiarlo. La invitación a conductores es una acción aparte que envía avisos.
- **Experimentos** muestra pruebas de precios para consulta. Compara el estado, los viajes y la conversión de cada variante. Una raya en la conversión indica que esa variante no tiene viajes. Si falta una prueba que esperabas ver, vuelve a abrir la página antes de sacar conclusiones.

Si falla un guardado, vuelve a abrir la sección y comprueba el valor antes de repetir el cambio.
