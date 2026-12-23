---
{
  "title": "Revisar ciudades y zonas operativas",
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

Los administradores y superadministradores pueden consultar y cambiar estas tablas desde **Ajustes**.

1. Abre **Ciudades activas**. En **Ciudades**, comprueba el nombre y el **Estado** de la fila. La lista también puede incluir ciudades inactivas.
2. Revisa **Límites**. **Configurado** indica que están las cuatro coordenadas del recuadro de la ciudad. Para corregir el nombre o la **Zona horaria**, pulsa **Editar** y después **Guardar**. Los límites se muestran solo para consulta.
3. Vuelve a **Ajustes** y abre **Zonas operativas**. Comprueba el **Tipo** antes de editar. Aquí solo puedes cambiar el nombre y el estado de la zona. La tabla no permite dibujar límites ni fijar tarifas.

En **Ciudades**, al pulsar **Activo** o **Inactivo** se abre un aviso. Léelo antes de confirmar con **Desactivar** o **Activar**: mientras una ciudad está desactivada, nadie puede pedir viajes con recogida allí. En **Zonas operativas**, usa **Desactivar** o **Activar** en la fila: también pregunta antes. Si la zona tiene tarifa mínima, solo se aplica mientras está activa. **Cancelar** al editar descarta lo que escribiste, pero no deshace un cambio de estado. Si aparece un error, vuelve a abrir la página y comprueba el estado antes de repetir la acción.

Una zona con tarifa mínima, como la del aeropuerto, solo la puede activar o desactivar un superadministrador.

Usa la columna **Viajes** de **Ciudades** solo como referencia. El recuento puede estar incompleto y un cero también puede aparecer si falla la consulta de viajes.
