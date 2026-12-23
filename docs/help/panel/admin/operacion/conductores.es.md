---
{
  "title": "Revisar el registro de un conductor y sus cancelaciones",
  "date": "2026-12-19",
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

1. En **Gente**, abre **Conductores**. Busca por nombre, teléfono o matrícula. Distingue **Registro sin terminar** de **En revisión**. Si falta la solicitud, consulta **Registros incompletos** y usa **Ver ficha del conductor** en la fila correcta.
2. En la ficha, revisa **Documentos**. Los requisitos dependen del tipo de vehículo. Para una primera aprobación, comprueba cuáles están verificados. Una foto subida puede seguir pendiente. Si falta información, vuelve a cargar la sección antes de decidir.
3. En **Cancelaciones de conductores**, elige 7, 30 o 90 días. Selecciona un motivo en **Motivos** o un nombre en **Conductores que más cancelan**. Comprueba en la tabla el motivo y la hora de cada caso.

Si la ficha indica que no se pudo leer el contrato, pulsa **Reintentar**. Puedes seguir consultando el resto del perfil. Espera a que termine la consulta antes de concluir que falta el contrato.

Los indicadores de arriba resumen todo el período. Los filtros de motivo y conductor cambian la lista, que muestra hasta 200 registros. **Marcar revisada** y **Quitar pausa** tienen efectos distintos. Para consultar un caso basta con abrir la ficha.
