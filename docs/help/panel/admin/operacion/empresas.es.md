---
{
  "title": "Revisar una empresa y distinguir la cuenta de sus conductores",
  "date": "2026-12-25",
  "audience": "panel/admin",
  "features": [
    "panel-businesses"
  ],
  "screens": [
    "apps/admin/src/app/businesses/page.tsx",
    "apps/admin/src/app/businesses/[id]/page.tsx"
  ]
}
---

1. En **Empresas**, elige **Pendientes** y abre la fila de la empresa. Las solicitudes más recientes aparecen primero. La marca **Flota** puede aparecer antes de que se apruebe la cuenta. Si una empresa ya aprobada agrega conductores, no vuelve a **Pendientes**: búscala en **Aprobadas** o **Todas**, donde junto al nombre dice cuántos conductores faltan por revisar.
2. Verifica los datos de contacto y las **Políticas**. En una solicitud pendiente que no es de flota, **Datos de la solicitud** muestra lo que escribió la empresa: sector, tamaño, viajes que calcula al mes, pago preferido y comentarios. Las solicitudes viejas no tienen esos datos. Si ves **Conductores de la flota**, revisa también las invitaciones. Los botones de cada conductor afectan solo a esa invitación. Para rechazar una invitación o solicitud de flota, indica un motivo de al menos tres caracteres.
3. Para decidir sobre la cuenta, usa los botones de arriba. **Aprobar** envía la decisión de inmediato. Con **Rechazar**, escribe en la ventana un motivo de al menos tres caracteres y confirma. Comprueba el nuevo estado junto al nombre de la empresa. En una empresa sin flota, anota antes lo que necesites: al decidir se borran los **Datos de la solicitud**. Si la rechazas, también se borran el teléfono y el correo, y no se puede deshacer. La ficha conserva el nombre, el NIT, la decisión, la fecha y quién la tomó.
   Cada solicitud se resuelve una sola vez. Una empresa rechazada no se puede aprobar después: tiene que enviar otra solicitud. Si otra persona decidió mientras tenías la ficha abierta, el panel quita el contacto y los botones y vuelve a leer la cuenta. Hace lo mismo si se corta la conexión al decidir, para mostrar si la decisión se guardó. Si no puede leerla, lo dice y muestra **Reintentar**.
4. En una cuenta aprobada, **Suspender** abre una ventana que también pide un motivo de al menos tres caracteres. Antes del motivo dice qué pasa con sus viajes: los que no tienen conductor, también los programados, se cancelan y avisamos a quien los pidió; los que ya tienen conductor siguen y los paga la empresa. En una suspendida, **Reactivar** la devuelve al estado de aprobada. Si cambió el estado mientras revisabas una flota, vuelve a abrir la ficha antes de decidir.

En la lista, **Borrado** en la columna **Contacto** indica que la empresa perdió el teléfono y el correo al rechazarse. Una raya indica que la cuenta no los tiene. Si solo tiene correo, aparece el correo.

La ficha muestra hasta 50 empleados y 20 viajes. El contador de empleados corresponde a los registros cargados.
