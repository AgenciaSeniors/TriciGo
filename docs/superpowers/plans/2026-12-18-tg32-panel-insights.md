# TG-32 · Read the panel without confusing different metrics

Scope reserved in comment 12481. Use the pending list and screen map from
#1560 (3464d859) as the integration target. Keep this branch independent
of that registry. No changes to the application, roles, data or CMS.

1. Check access for each role, filters, calculation, periods and missing
   data against the current pages and the services they call.
2. Remove just panel-dashboard, panel-metrics and panel-competitors in a
   disposable inventory and expect missing notes and articles.
3. Write guides matching each declared role in Spanish, English and
   Portuguese. Provide an English technical note per topic. Keep the notes
   in plans while the inventory is pending.
4. Check all languages, role-specific screens and the registry in a scratch
   copy, including an omitted-file control. Do not publish any content.
