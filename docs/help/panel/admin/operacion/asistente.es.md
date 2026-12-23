---
{
  "title": "Revisar y ajustar el asistente de los conductores",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "driver-assistant"
  ],
  "screens": [
    "apps/admin/src/app/assistant/page.tsx"
  ]
}
---

1. En **Asistente**, elige el período. Arriba ves cuántas preguntas hubo, cuántas acciones confirmaron los conductores, cuántas respuestas no sirvieron y cuántas veces no contestó. La barra muestra el gasto del mes y su tope.
2. Filtra por **No sirvió**, **Respuesta fija** o **No contestó**, o busca por conductor o por una palabra. Abre una conversación: se ve como la vio el conductor, con los datos de su cuenta en ese momento.
3. Si una respuesta sale mal porque la regla falta o está mal escrita, abre **Preguntas de Ayuda**, corrígela en los tres idiomas y pulsa **Guardar**. Vale desde la pregunta siguiente.

Para encenderlo, apagarlo o cambiar sus límites, abre **Ajustes** y luego **Configuración de plataforma**. Las claves empiezan por `driver_assistant`. Solo un súper administrador puede guardarlas. Con `driver_assistant_mode` en `test` lo ven solo las cuentas de prueba.

**Respuesta fija** quiere decir que el control no dejó pasar el texto del asistente y el conductor vio una frase segura con sus datos. Si se repite con la misma pregunta, suele faltar ese tema en la Ayuda.

Las conversaciones se borran a los 90 días y tienen datos de la cuenta de cada conductor. No las copies fuera del panel.
