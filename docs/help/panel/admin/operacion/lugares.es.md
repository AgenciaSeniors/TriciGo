---
{
  "title": "Revisar un lugar y decidir sobre una sugerencia",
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

Los administradores y superadministradores pueden modificar los lugares del mapa. Antes de agregar uno, comprueba si ya existe.

1. En **Puntos de interés**, busca el nombre y compara la dirección y el municipio. Si falta el lugar, quita los filtros de categoría y fuente y desmarca **Solo activos**. La marca **CERRADO** indica que el registro está inactivo.
2. Para corregir un lugar, pulsa **Editar**, revisa las coordenadas y guarda los cambios. **EDITADO** indica que la actualización automática respeta los cambios del equipo. Si desbloqueas un lugar importado, una actualización posterior puede sobrescribirlos.
3. Si debes ocultar un lugar de las búsquedas, abre **Más acciones**, elige **Desactivar** y confirma. Para recuperarlo, desmarca **Solo activos** y usa el botón del ojo en su fila.

## Revisar una sugerencia

En **Puntos de interés**, pulsa **Lugares sugeridos**, arriba. Se abre **Sugerencias de lugares**. La lista empieza con las sugerencias pendientes y muestra hasta 100 por filtro. Comprueba el nombre, la categoría y la ubicación antes de decidir.

- **Aprobar** pide confirmación y agrega el lugar al mapa y a las búsquedas para todos.
- **Rechazar** requiere un motivo. Explica qué falta o qué está incorrecto. El motivo queda en el panel, debajo del nombre del lugar. La app no se lo muestra a quien lo sugirió.

Si falla la carga de la lista, pulsa **Volver a intentar**. La página **Validación**, en **Operación**, no trata de lugares: muestra la aceptación y la navegación automáticas de los viajes en 7, 14 o 30 días. Para decidir sobre un lugar, vuelve a **Lugares sugeridos**.
