---
{
  "title": "Escribirle al conductor del viaje",
  "date": "2026-12-18",
  "audience": "pasajero",
  "features": [
    "messages"
  ],
  "screens": [
    "apps/client/app/chat/[rideId].tsx",
    "apps/web/src/app/chat/[rideId]/page.tsx"
  ]
}
---

1. Cuando un conductor acepte el viaje, toca **Mensaje** debajo del mapa en la app. En la web, elige **Mensajes** en la pantalla de seguimiento.
2. Escribe hasta 500 caracteres y pulsa el botón de enviar. Si prefieres una respuesta rápida, tócala una sola vez. Se envía al momento, sin pedir confirmación.
3. Antes de la recogida, la app ofrece respuestas como **Ya salgo**. La app envía la frase que ves. En la web, las respuestas rápidas se envían en español aunque las veas en otro idioma.

Un reloj en la app o un aviso de mensaje pendiente en la web indica que el envío sigue sin confirmarse. Si pierdes la conexión, el chat vuelve a intentarlo cuando regresa la señal. Una marca indica que el mensaje se envió. Dos indican que el conductor abrió el chat.

Al terminar o cancelar el viaje ya no puedes enviar mensajes, ni siquiera los que quedaron pendientes. Para consultar la conversación en la web, abre el detalle del viaje y elige **Ver los mensajes del viaje** si aparece bajo los datos del conductor.
