---
{
  "title": "Revisar la audiencia de un aviso y comprobar el envío",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-notifications"
  ],
  "screens": [
    "apps/admin/src/app/notifications/page.tsx"
  ]
}
---

1. En **Contenido**, abre **Notificaciones push**. Revisa **Envíos del panel** para evitar duplicados. Muestra hasta 50 registros recientes de avisos manuales.
2. Pulsa **Nuevo aviso**. En **Audiencia**, elige **Todos**, **Pasajeros**, **Conductores** o **Usuario específico**. Completa **Título** y **Cuerpo** sin incluir datos privados.
3. Para una persona, busca por nombre o teléfono en **Elegir usuario**. Comprueba ambos datos y selecciona la fila correcta. Si editas o vacías la búsqueda, se borra la selección. Aunque escribas el mismo nombre, comprueba el teléfono y vuelve a seleccionar la fila. **Enviar push** inicia el envío individual sin otra confirmación. En caso de duda, pulsa **Cancelar** y empieza de nuevo.
4. Para un grupo, **Enviar push** abre una vista previa. Comprueba el texto, el grupo y el alcance estimado. Si el recuento da cero, el envío queda bloqueado. Si falla el cálculo, el panel permite seguir. Ante cualquier duda, elige **No enviar**. Una vez confirmado, el envío es irreversible.

**Enviados** cuenta los envíos a dispositivos que aceptó el servicio de notificaciones. Una persona puede tener varios dispositivos. **Historial de notificaciones** muestra avisos guardados en la aplicación y su estado de lectura. Ninguna de estas cifras confirma la recepción en el teléfono.

Si después de un envío individual ves «Enviadas 0», el aviso no llegó a ningún teléfono. Si la persona no tiene las notificaciones activas, lo verá al abrir la app. Si apagó las promociones y ofertas en su app, no le llega de ninguna forma. Cuando sea importante, usa otra vía.

Si el envío se interrumpe, evita repetirlo. Algunas personas podrían recibir el mismo mensaje dos veces. En el historial, **Reintentar** vuelve a consultar los registros.
