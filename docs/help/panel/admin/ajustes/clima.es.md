---
{
  "title": "Comprobar el recargo por mal tiempo y declarar lluvia",
  "date": "2026-12-18",
  "audience": "panel/admin",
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

Solo un superadministrador puede activar o desactivar el recargo general. Si tienes ese rol, revisa primero si hay una declaración de lluvia vigente. Usa el control del recargo por mal tiempo y confirma el cambio. Al desactivarlo se suspende el recargo en todo el país. Si lo vuelves a activar antes de que venza la declaración, esta puede volver a aplicarse.
