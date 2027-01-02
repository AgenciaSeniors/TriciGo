---
{
  "title": "Revisar un vehículo y comprobar una chapa repetida",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-vehicles"
  ],
  "screens": [
    "apps/admin/src/app/vehicle-review/page.tsx"
  ]
}
---

1. Abre **Vehículos en revisión**. Si el conductor aún espera su primera aprobación, revisa el vehículo desde la ficha del conductor.
2. En **Documentos**, compara **Foto del vehículo** con **Circulación**. Si el vehículo no tiene chapa, también puedes comprobar la factura de compra. Abre la imagen o usa **Ver documento** para consultar un PDF.
3. Si todo coincide, elige **Aprobar**. Para pedir una corrección, elige **Rechazar**, explica al conductor qué debe corregir y confirma con **Rechazar vehículo**.
4. Si el vehículo ya está aprobado y falta confirmar la chapa, revisa **Otras cuentas con esta chapa** cuando aparezca. Usa **Confirmar chapa** solo después de verificar en la circulación que pertenece a ese vehículo.

Una sola cuenta puede estar conectada a la vez con la misma chapa confirmada. Si la tarjeta cambió, revisa los datos nuevos antes de decidir.

## Si **Aprobar** está apagado

La tarjeta dice en rojo qué falta. Lo más común es la licencia: cuando un conductor cambia el tipo o la chapa, la app le pide otra foto y esa foto llega sin verificar. Pulsa el nombre del conductor y, en **Documentos** de su ficha, pulsa **Verificar** en **Licencia de conducción**. Después aprueba el vehículo en esa misma ficha, en **Vehículos**.
