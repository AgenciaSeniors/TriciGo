---
{
  "title": "Check a place and review a suggestion",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-places"
  ],
  "screens": [
    "apps/admin/src/app/pois/page.tsx",
    "apps/admin/src/app/pois/submissions/page.tsx",
    "apps/admin/src/app/validation/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

Admins and super admins can change the places shown on the map. Check for an existing entry before adding one.

1. In **Puntos de interés**, search by name and compare the address and municipality. If the place is missing, clear the category and source filters and uncheck **Solo activos** (active only). **CERRADO** marks an inactive entry.
2. To correct a place, select **Editar** (edit), check the coordinates and save. **EDITADO** means automatic updates preserve the team's changes. Unlocking an imported place lets a later update overwrite those changes.
3. To hide a place from searches, open **Más acciones**, select **Desactivar** and confirm. To restore it, uncheck **Solo activos** and select the eye button on its row.

## Review a suggestion

In **Puntos de interés**, select **Lugares sugeridos** at the top. It opens **Sugerencias de lugares**. The list starts with pending suggestions and shows up to 100 per filter. Check the name, category and location before deciding.

- **Aprobar** asks for confirmation and adds the place to the map and search results for everyone.
- **Rechazar** requires a reason. Explain what is missing or incorrect. The reason stays in the panel, below the place's name. The app does not show it to the person who suggested the place.

If the list fails to load, select **Volver a intentar**. The **Validación** page, under **Operación**, is not about places: it reports automatic ride acceptance and navigation over 7, 14 or 30 days. Return to **Lugares sugeridos** to review a place.
