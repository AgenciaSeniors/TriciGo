---
{
  "title": "Distinguir qué se puede consultar o cambiar en Ajustes",
  "date": "2026-12-23",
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

En **Ajustes**, los administradores y superadministradores pueden abrir estas secciones. Solo los superadministradores pueden guardar cambios en ellas.

- **Automatización** muestra las reglas que el sistema aplica solo, como la aprobación de conductores y la resolución de fraude. Comprueba si cada regla dice **Activado** o **Desactivado**. El interruptor guarda el cambio al pulsarlo, sin pedir confirmación. Si la regla tiene un plazo, escribe en **Horas** un número mayor que cero y pulsa **Guardar**.
- **Feature flags** muestra la clave y la descripción de cada función. Si eres superadministrador, al pulsar el interruptor se abre un aviso. Comprueba la clave y a quién afecta el cambio antes de elegir **Encender** o **Apagar**. Si tienes dudas, pulsa **Cancelar** para conservar el estado actual.
- **Configuración de plataforma** muestra los valores por clave. Cada fila editable tiene su propio botón **Guardar**. Si solo necesitas consultar un valor, evita cambiarlo. La invitación a conductores es una acción aparte que envía avisos.

Si falla un guardado, vuelve a abrir la sección y comprueba el valor antes de repetir el cambio.
