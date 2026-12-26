---
{
  "title": "Aprobar a un conductor y revisar sus cancelaciones",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-drivers"
  ],
  "screens": [
    "apps/admin/src/app/drivers/page.tsx",
    "apps/admin/src/app/drivers/[id]/page.tsx",
    "apps/admin/src/app/incomplete-drivers/page.tsx",
    "apps/admin/src/app/driver-cancellations/page.tsx"
  ]
}
---

1. En **Gente**, abre **Conductores**. Busca por nombre, teléfono o matrícula. **Registro sin terminar** quiere decir que la persona todavía no envió la solicitud: abre su fila para ver qué falta, o entra en **Registros incompletos** para escribirle por WhatsApp. **En revisión** quiere decir que ya la envió y espera tu decisión.
2. En la ficha, abre cada archivo de **Documentos**. Los obligatorios dependen del tipo de vehículo. Si un archivo está bien, pulsa **Verificar**. Si no, pulsa **Rechazar**, elige los motivos y pulsa **Confirmar rechazo**: al conductor le llega un aviso con lo que debe corregir.
3. **Aprobar** se enciende cuando todos los obligatorios están verificados. Mientras tanto, debajo del botón dice cuántos van. Para rechazar la solicitud completa, abre **Más acciones**, elige **Rechazar** y escribe el motivo.

La primera aprobación también acredita el bono del conductor. El mensaje que sale al aprobar dice si se pudo: cárgalo a mano solo si ese mensaje lo pide.

Si la ficha indica que no se pudo leer el contrato, pulsa **Reintentar**. Puedes seguir consultando el resto del perfil. Espera a que termine la consulta antes de concluir que falta el contrato.

## Revisar cancelaciones

1. En **Cancelaciones de conductores**, elige 7, 30 o 90 días. Selecciona un motivo en **Motivos** o un nombre en **Conductores que más cancelan**.
2. Todo lo del caso se lee en su fila: el motivo, lo que escribió el conductor, el momento y el resultado. Si pulsas el nombre se abre la ficha del conductor, que no muestra sus cancelaciones.
3. **Marcar revisada** solo deja constancia de que alguien vio el caso. **Quitar pausa** termina la pausa en el momento, sin pedir confirmación, y el conductor vuelve a recibir ofertas.

Los indicadores de arriba resumen todo el período. Los filtros de motivo y conductor cambian la lista, que muestra hasta 200 registros.
