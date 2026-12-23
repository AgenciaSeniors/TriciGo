---
{
  "title": "Declarar lluvia desde el panel de operaciones",
  "date": "2026-12-18",
  "audience": "panel/operador",
  "features": [
    "panel-weather"
  ],
  "screens": [
    "apps/admin/src/app/settings/weather/page.tsx"
  ]
}
---

Abre **Operación** → **Clima y lluvia**. Revisa el multiplicador y la hora del último chequeo del clima. El sistema consulta cinco puntos de La Habana cada 15 minutos y aplica un solo recargo en todo el país. Actualizar la página vuelve a mostrar los datos disponibles.

1. Si está lloviendo y el recargo automático no lo refleja, busca **Lluvia a mano** y pulsa **Está lloviendo**.
2. Revisa el multiplicador y la hora de fin en Cuba. El cambio afecta a los viajes nuevos de todo el país durante dos horas. Los viajes ya pedidos conservan su precio. Si el recargo automático es mayor, se aplica el mayor de los dos.
3. Para continuar, confirma con **Está lloviendo**. Espera **Guardado correctamente** y comprueba la hora de fin. Si falla el guardado, actualiza la página y revisa el estado antes de repetir la operación.
4. Si deja de llover antes, pulsa **Apagar** y confirma. El recargo automático puede seguir activo. Al cumplirse las dos horas, la declaración manual termina sola.

Si el recargo general está desactivado, el botón de lluvia queda deshabilitado. Pide a un superadministrador que revise el ajuste. Si no aparece la opción manual, actualiza la página y avisa al equipo si sigue sin aparecer.
