---
{
  "title": "Check what you can view or change in Settings",
  "date": "2026-12-21",
  "audience": "panel/admin",
  "features": [
    "panel-settings"
  ],
  "screens": [
    "apps/admin/src/app/settings/page.tsx",
    "apps/admin/src/app/settings/automation/page.tsx",
    "apps/admin/src/app/settings/feature-flags/page.tsx",
    "apps/admin/src/app/settings/platform-config/page.tsx"
  ]
}
---

Admins and super admins can open these three sections under **Settings**. Only super admins can save changes to automation rules, feature flags and platform configuration.

- **Automation** shows rules for driver approval and fraud resolution. Check each rule's status and unit. Selecting a switch saves the change immediately. To change a threshold, enter a number greater than zero and select **Save** beside the field.
- **Feature flags** lists keys and descriptions. A flag marked **No effect in the apps** will not change app behavior. Check the key and scope in the confirmation message before making a change.
- **Platform configuration** lists values by key. Each editable row has its own **Save** button. Leave the values unchanged when looking them up. Inviting drivers is a separate action that sends notifications.

If a save fails, reopen the section and check the value before trying again.
