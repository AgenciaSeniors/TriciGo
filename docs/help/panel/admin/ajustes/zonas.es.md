---
{
  "title": "Revisar ciudades y zonas operativas",
  "date": "2026-12-18",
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

Los administradores y superadministradores pueden consultar y cambiar estas tablas desde **Ajustes**.

1. Abre **Ciudades activas**. En **Ciudades**, comprueba el nombre y el **Estado** de la fila. La lista también puede incluir ciudades inactivas.
2. Revisa **Límites**. **Configurado** indica que están las cuatro coordenadas del recuadro de la ciudad. Para corregir el nombre o la **Zona horaria**, pulsa **Editar** y después **Guardar**. Los límites se muestran solo para consulta.
3. Vuelve a **Ajustes** y abre **Zonas operativas**. Comprueba el **Tipo** antes de editar. Aquí solo puedes cambiar el nombre y el estado de la zona. La tabla no permite dibujar límites ni fijar tarifas.

En ambas tablas, pulsar **Activo** o **Inactivo** cambia el estado de inmediato. **Cancelar** descarta lo escrito en la fila, pero no revierte ese cambio. Si aparece un error, vuelve a abrir la página y comprueba el estado antes de repetir la acción.

Usa **Viajes** como referencia. El recuento puede estar incompleto y un cero también puede aparecer si falla la consulta de viajes.
