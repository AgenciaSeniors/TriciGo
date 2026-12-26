---
{
  "title": "Escribirle al conductor del viaje",
  "date": "2026-12-23",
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

1. Cuando un conductor acepte el viaje, toca **Mensaje** debajo del mapa en la app. En la web, toca **Mensajes** en la pantalla de seguimiento.
2. Escribe hasta 500 caracteres y toca el botón de enviar. Si prefieres una respuesta rápida, como **Ya salgo**, tócala una sola vez: se envía al momento, sin pedir confirmación.
3. Las respuestas rápidas le llegan al conductor en español, aunque en tu pantalla las veas en otro idioma. Algunas solo aparecen antes de la recogida.

## Si el mensaje no sale

Un reloj en la app o un aviso de mensaje pendiente en la web indica que todavía no se envió. Si pierdes la conexión, deja el chat abierto: el mensaje sale solo cuando regresa la señal. Si cierras el chat antes, vuelve a abrirlo para que se envíe.

Una marca indica que el mensaje se envió. Dos indican que el conductor abrió el chat, pero la segunda la verás al volver a entrar.

## Cuando termina el viaje

Al terminar o cancelar el viaje ya no puedes enviar mensajes, ni siquiera los que quedaron pendientes. Para leer la conversación en la web, abre el detalle del viaje y toca **Ver los mensajes del viaje** si aparece bajo los datos del conductor.
