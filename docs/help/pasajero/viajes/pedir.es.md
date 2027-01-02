---
{
  "title": "Pedir un viaje para ahora y comprobar el precio",
  "date": "2026-12-23",
  "audience": "pasajero",
  "features": [
    "book"
  ],
  "screens": [
    "apps/client/app/(tabs)/index.tsx",
    "apps/web/src/app/book/page.tsx"
  ]
}
---

## En la app de pasajero

1. Toca **Buscar dirección o lugar…**, escribe el destino y elige un resultado. Comprueba dónde te van a recoger. Si el punto no coincide con tu entrada, toca la recogida para corregirlo.
2. Si se abre el mapa, muévelo hasta que el marcador quede en el lugar correcto y toca **Confirmar ubicación**. Si el botón dice **Confirmar de todos modos**, no hay una calle cerca del marcador: acércalo a la calle antes de tocar.
3. Si tu entrada es difícil de encontrar, toca **Agregar detalles (apto, edificio, timbre)** debajo de la dirección y deja una referencia para el conductor.
4. Elige el vehículo, revisa el precio y comprueba el **Método de pago**. El botón **Solicitar viaje** incluye el vehículo elegido. Tócalo una sola vez cuando quieras iniciar la búsqueda.

Si falta el precio, revisa los dos puntos y tu conexión. **Reintentar** vuelve a calcular la tarifa. Espera a que aparezca el precio antes de pedir el viaje. Si el viaje mide más de 50 km, la app lo dice y el botón queda en **El viaje es demasiado largo**: cambia la recogida o el destino.

Si la búsqueda dice **No pudimos buscar. Revisa tu conexión.**, revisa tu conexión y toca **Reintentar**. Mientras tanto puedes usar **Elegir en el mapa**. Si dice **No pudimos buscar. Mostramos resultados guardados.**, puedes elegir uno de esos lugares.

## En la web

En la portada, toca **Solicitar viaje** e inicia sesión si te lo pide. En **¿Dónde te recogemos?** y **¿A dónde vas?**, elige un resultado para cada dirección. Revisa el vehículo, la **Tarifa estimada** y el **Método de pago**. Para enviar el pedido, toca el botón que empieza por **Solicitar** y muestra el vehículo y el precio.

Si el precio se actualiza, revísalo antes de continuar. Cuando veas que ya se está buscando conductor, sigue el pedido en esa pantalla.
