---
{
  "title": "Revisar y ajustar el asistente de los conductores",
  "date": "2026-12-24",
  "audience": "panel/admin",
  "features": [
    "driver-assistant",
    "rider-assistant"
  ],
  "screens": [
    "apps/admin/src/app/assistant/page.tsx"
  ]
}
---

Arriba eliges la app: **Conductores** o **Pasajeros**. Cada una tiene su propio asistente, con sus conversaciones, sus números y su tope de gasto; lo que sigue vale para las dos.

1. En **Asistente**, elige el período. Arriba ves cuántas preguntas hubo, cuántas acciones confirmaron los conductores, cuántas respuestas no sirvieron y cuántas veces no contestó. La barra muestra el gasto del mes y su tope.
2. Filtra por **No sirvió**, **No supo contestar** o **No contestó**, o busca por conductor o por una palabra. Abre una conversación: se ve como la vio el conductor, con los datos de su cuenta en ese momento.
3. Si una respuesta sale mal porque la regla falta o está mal escrita, abre **Preguntas de Ayuda**, corrígela en los tres idiomas y pulsa **Guardar**. Vale desde la pregunta siguiente.

Para encenderlo, apagarlo o cambiar sus límites, abre **Ajustes** y luego **Configuración de plataforma**. Las claves empiezan por `driver_assistant`, y las del asistente de los pasajeros, por `rider_assistant`. Solo un súper administrador puede guardarlas. Con `driver_assistant_mode` en `test` lo ven solo las cuentas de prueba. Al encenderlo, la app empieza a ofrecerlo cuando el proveedor contesta, como mucho 10 minutos después. Si el aviso sigue en esta página, falta la clave del proveedor o no funciona.

**No supo contestar** quiere decir que ninguna frase publicada contestaba la pregunta: el asistente lo dijo y ofreció una persona. No inventa texto: contesta con frases de las preguntas de Ayuda, de las guías y de la cuenta del conductor. Si se repite con la misma pregunta, falta ese tema en la Ayuda.

Las conversaciones se borran a los 90 días y tienen datos de la cuenta de cada conductor. No las copies fuera del panel.
