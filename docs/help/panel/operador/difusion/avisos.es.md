---
{
  "title": "Comprobar el destinatario de un aviso individual",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-notifications"
  ],
  "screens": [
    "apps/admin/src/app/notifications/page.tsx"
  ]
}
---

Como operador puedes enviar un aviso a una persona y consultar el historial de envíos manuales. Los envíos a grupos y la consulta de las bandejas de los usuarios corresponden a los administradores.

1. En **Contenido**, abre **Notificaciones push**. En **Envíos del panel**, comprueba si el equipo ya envió el aviso. La lista muestra hasta 50 registros recientes.
2. Pulsa **Nuevo aviso**. La única opción de **Audiencia** es **Usuario específico**. En **Elegir usuario**, escribe al menos dos caracteres del nombre o teléfono. Compara el nombre y el número antes de seleccionar la fila.
3. Si editas o vacías la búsqueda, se borra la selección. Aunque escribas el mismo nombre, comprueba el teléfono y vuelve a seleccionar la fila. En caso de duda, pulsa **Cancelar** y empieza de nuevo.
4. Completa **Título** y **Cuerpo** sin incluir datos privados. Revisa el destinatario y el texto antes de pulsar **Enviar push**. El envío comienza de inmediato, sin otra confirmación.

**Enviados** cuenta los envíos aceptados para dispositivos. Una persona puede tener varios. La cifra no confirma que haya leído el aviso.

Si ves «Enviadas 0», el aviso no llegó a ningún teléfono. Si la persona no tiene las notificaciones activas, lo verá al abrir la app. Si apagó las promociones y ofertas en su app, no le llega de ninguna forma. Cuando sea importante, usa otra vía.

 Si falla la carga del historial, **Reintentar** vuelve a consultarlo. Si falta un registro o se interrumpió el envío, consulta al equipo antes de repetirlo para evitar duplicados.
