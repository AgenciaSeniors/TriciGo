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

Admins and super admins can open these four sections under **Settings**. Only super admins can save changes to automation rules, feature flags and platform configuration.

- **Automation** shows rules for driver approval, fraud resolution and incident closure. Check each rule's status and unit. Selecting a switch saves the change immediately. To change a threshold, enter a number greater than zero and select **Save** beside the field.
- **Feature Flags** lists the key and description of each feature. If you are a super admin, selecting a switch opens a confirmation dialog. Check the key and who the change affects before choosing **Turn on** or **Turn off**. If in doubt, select **Cancel** to keep the current setting.
- **Platform configuration** lists values by key. Each editable row has its own **Save** button. Leave the values unchanged when looking them up. Inviting drivers is a separate action that sends notifications.
- **Experiments** shows read-only pricing tests. Compare the status, ride counts and conversion rates for each variant. A dash in the conversion field means that variant has no rides. If an expected test is missing, reopen the page before drawing conclusions.

If a save fails, reopen the section and check the value before trying again.
