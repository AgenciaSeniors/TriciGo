---
{
  "title": "Check what you can view or change in Settings",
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

The panel is only in Spanish. Buttons and sections appear here as you will see them.

In **Ajustes**, administrators and super administrators can open these sections. Only super administrators can save changes in them.

- **Automatización** shows the rules the system applies by itself, such as driver approval and fraud resolution. Check whether each rule says **Activado** or **Desactivado**. The switch saves the change as soon as you select it, without asking you to confirm. If the rule has a time limit, write a number above zero in **Horas** and select **Guardar**.
- **Feature flags** shows the key and the description of each feature. If you are a super administrator, selecting the switch opens a notice. Check the key and who the change affects before you choose **Encender** or **Apagar**. If you are in doubt, select **Cancelar** to keep things as they are.
- **Configuración de plataforma** shows the values by key. Each row you can edit has its own **Guardar** button. If you only need to look at a value, do not change it. Inviting drivers is a separate action that sends notices.

If saving fails, open the section again and check the value before you repeat the change.
