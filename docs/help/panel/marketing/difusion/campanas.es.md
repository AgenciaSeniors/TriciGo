---
{
  "title": "Elegir el segmento y revisar una campaña antes de programarla",
  "date": "2026-12-23",
  "audience": "panel/marketing",
  "features": [
    "panel-campaigns"
  ],
  "screens": [
    "apps/admin/src/app/campaigns/page.tsx",
    "apps/admin/src/app/segments/page.tsx"
  ]
}
---

1. En **Segmentos**, distingue **Inactivos**, que incluye a quienes nunca pidieron un viaje, de **Viajaron, +30 días sin pedir**, que exige haber viajado. Esta lista es de pasajeros. No necesitas exportarla para preparar una campaña.
2. En **Campañas**, abre **Nueva campaña**. Escribe el **Nombre** interno y elige primero **Audiencia** y después **Segmento**. Si cambias de **Pasajeros** a **Conductores** con un segmento exclusivo de pasajeros, el grupo cambia a **Todos**. Revisa la selección antes de continuar.
3. Elige **Canal**. El correo solo llega a direcciones confirmadas de personas que aceptaron recibir novedades. Completa **Título del mensaje** y **Cuerpo**.
4. **Enviar ahora** está marcado al empezar. Para programar, desmárcalo y elige una fecha futura en **Programar para (hora de Cuba)**. Pulsa **Programar** para revisar el mensaje, la hora, el grupo y la cantidad estimada. Si faltan datos o algo no coincide, elige **Volver**. Si todo está bien, pulsa otra vez **Programar** en ese cuadro. La campaña aparece en la lista como **Programada**.

Para terminar la revisión sin programar nada, vuelve al formulario sin confirmar. El grupo se calcula de nuevo al enviar. Desde tu cuenta de marketing solo puedes cancelar tus propias campañas programadas antes de que empiece el envío.

**Código promocional (opcional)** solo ofrece códigos públicos, aprobados y activos que se pueden usar a la hora del envío. El sistema lo comprueba otra vez al guardar y justo antes de enviar. Si el código ya no sirve, la campaña no sale por ningún canal y la lista muestra **Falló** con el motivo. Mientras la campaña está programada, ese código no se puede eliminar. El código solo aparece en el correo: para una campaña push, escríbelo en el mensaje.

**Por provincia de recogida** agrupa a los pasajeros según la provincia donde pidieron su viaje más reciente. Puede no ser donde viven. **Desconocida (sin pedidos)** reúne a quienes nunca pidieron y a los pocos que pidieron fuera de las 16 provincias.
