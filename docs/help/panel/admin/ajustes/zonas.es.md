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

Cambiar el estado siempre pide confirmación y explica qué deja de funcionar. En **Ciudades**, pulsa **Activo** o **Inactivo** en la fila. En **Zonas operativas**, usa **Activar** o **Desactivar**: si la zona tiene tarifa mínima, solo se aplica mientras está activa. Si aparece un error, recarga la página y comprueba el estado antes de repetir el cambio.

Usa **Viajes** como referencia. El recuento puede estar incompleto y un cero también puede aparecer si falla la consulta de viajes.
