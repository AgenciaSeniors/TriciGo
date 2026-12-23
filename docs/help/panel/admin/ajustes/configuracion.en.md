---
{
  "title": "Check what you can view or change in Settings",
  "date": "2026-12-20",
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

The panel is only in Spanish. Buttons and sections appear here as you will see them.

Admins and super admins can open these four sections under **Ajustes**. Only super admins can save changes to automation rules, feature flags and platform configuration.

- **Automatización** shows rules for driver approval, fraud resolution and incident closure. Check each rule's status and unit. Selecting a switch saves the change immediately. To change a threshold, enter a number greater than zero and select **Guardar** beside the field.
- **Feature Flags** lists the key and description of each feature. If you are a super admin, selecting a switch opens a confirmation dialog. Check the key and who the change affects before choosing **Encender** or **Apagar**. If in doubt, select **Cancelar** to keep the current setting.
- **Configuración de plataforma** lists values by key. Each editable row has its own **Guardar** button. Leave the values unchanged when looking them up. Inviting drivers is a separate action that sends notifications.
- **Experimentos** shows read-only pricing tests. Compare the status, ride counts and conversion rates for each variant. A dash in the conversion field means that variant has no rides. If an expected test is missing, reopen the page before drawing conclusions.

If a save fails, reopen the section and check the value before trying again.
