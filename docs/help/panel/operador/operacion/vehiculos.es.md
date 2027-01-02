---
{
  "title": "Comprobar documentos y pedir una corrección",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-vehicles"
  ],
  "screens": [
    "apps/admin/src/app/vehicle-review/page.tsx"
  ]
}
---

1. Abre **Vehículos en revisión**. Si la lista no carga, elige **Reintentar**. Si todavía ves tarjetas después de un aviso de error, usa **Recargar** antes de decidir.
2. En cada tarjeta, comprueba **Foto del vehículo** y **Circulación**. Si dice **Sin chapa**, revisa **Circulación o factura de compra**. Si aparece **No se pudo cargar**, vuelve a abrir la página antes de concluir que falta el documento.
3. Si los documentos son correctos, elige **Aprobar**. Si falta algo, usa **Rechazar**. Escribe un motivo claro de al menos tres caracteres, por ejemplo «La chapa no se ve en la foto». El conductor verá el texto. Confirma con **Rechazar vehículo**.
4. Si solo aparece **Confirmar chapa**, el vehículo ya está aprobado. Compara la chapa con la circulación antes de confirmarla. Si tienes dudas, deja la tarjeta pendiente.

## Si **Aprobar** está apagado

La tarjeta dice en rojo qué falta. Lo más común es la licencia: cuando un conductor cambia el tipo o la chapa, la app le pide otra foto y esa foto llega sin verificar. Pulsa el nombre del conductor y, en **Documentos** de su ficha, pulsa **Verificar** en **Licencia de conducción**. Después aprueba el vehículo en esa misma ficha, en **Vehículos**.
