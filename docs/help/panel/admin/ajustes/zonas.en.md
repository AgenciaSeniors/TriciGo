---
{
  "title": "Check cities and operational zones",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-zones"
  ],
  "screens": [
    "apps/admin/src/app/settings/cities/page.tsx",
    "apps/admin/src/app/settings/zones/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

Admins and super admins can view and change these tables under **Ajustes**.

1. Open **Ciudades activas**. In **Ciudades**, check the name and **Estado** on the row. The list can include inactive cities too.
2. Check **Límites**. **Configurado** means all four coordinates for the city's bounding box are present. To correct the name or **Zona horaria**, select **Editar** and then **Guardar**. Bounds are read-only here.
3. Return to **Ajustes** and open **Zonas operativas**. Check the **Tipo** before editing. You can change only the zone name and status here. This table has no controls for drawing boundaries or setting fares.

In **Ciudades**, selecting **Activo** or **Inactivo** opens a dialog. Read it before confirming with **Desactivar** or **Activar**: while a city is off, nobody can request rides with pickup there. In **Zonas operativas**, use **Desactivar** or **Activar** on the row: it asks first too. A zone's minimum fare, if it has one, only applies while the zone is active. **Cancelar** while editing discards what you typed but does not undo a status change. If you see an error, reopen the page and check the status before trying again.

Only a super administrator can turn on or off a zone that has a minimum fare, such as the airport.

Treat the **Viajes** column in **Ciudades** as a guide only. The count may be incomplete, and a failed ride lookup can also produce a zero.
