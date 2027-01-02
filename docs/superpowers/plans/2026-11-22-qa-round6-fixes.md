# Ronda 6 y bugs abiertos: plan de arreglos

**Objetivo:** arreglar R6-01 a R6-08 y los bugs viejos que siguen abiertos (R2-06, R2-08, R2-09), todos de la app del pasajero, con una prueba por arreglo. Fichas y pasos: `docs/qa/bugs-rondas.md`.

**Fuera de alcance:** cambios en la base o en Edge Functions. Los pocos cambios en la web son los que salen de `@tricigo/utils` (R6-01, R6-02, R6-05). La app del conductor no se toca.

| Bug | Causa | Arreglo | Prueba |
|---|---|---|---|
| R6-01 | Sin origen en Cuba no hay distancia: una fila de Google mal ubicada le gana a la nuestra, y el tope de resultados deja afuera la mejor de `search_pois_smart` (le resta 0,35 por ser zona). | `capSearchResults`: en la búsqueda nacional, la mejor fila de nuestra base siempre entra en la lista (ocupa el último lugar si había quedado afuera). En el pasajero, su versión web y la web. | `packages/utils` |
| R6-02 | `searchPoisSupabase` une `[address, municipality, province]` sin mirar si ya están. | `joinAddressParts`: recorta espacios y no repite una parte igual a la última. | `packages/utils` |
| R6-03 | La fila de servicio y el botón de pago no tienen `selected`. | `accessibilityState={{ selected }}` y `accessibilityRole`. | guardia con el compilador de TS |
| R6-04 | `useETA` no recalcula si el chofer se movió menos de `MIN_MOVE_M`, aunque cambió el destino. | `etaNeedsRecalc`: con destino nuevo, recalcula siempre. | `apps/client` |
| R6-05 | `formatArrivalTime` usa la hora del teléfono y escribe "AM" a mano. | Hora de Cuba con `Intl`, en español. | `packages/utils` |
| R6-06 | El chat no sabe que el viaje terminó. | `isRideChatOpen`: con el viaje fuera de los estados de 00653, el campo se desactiva y un texto dice que el chat se cerró. | `packages/utils` |
| R6-07 | `confirmAddStop` limpia `pendingStop` pero deja `addStopVisible`. | Cerrar la hoja al confirmar. | guardia con el compilador de TS |
| R6-08 | `RideCompleteView` y `ride/[id].tsx` no le pasan las paradas a `RouteSummary`. | Leer `getRideWaypoints` y pasarlas. | mapeo en `apps/client` |
| R2-06 | El servidor crea el enlace en todo viaje aceptado, y el indicador solo mira `share_token`. | Indicador solo si la persona compartió (guardado por viaje) o tiene contactos de confianza con envío automático. | `apps/client` |
| R2-08 | El estado en línea sale de `isConnected` (hay red), no de si hay internet. | NetInfo prueba nuestro servidor (`/auth/v1/health`) y el estado usa `isInternetReachable`. | `apps/client` |
| R2-09 | El inicio divide el saldo por la tasa del día; la billetera muestra el ancla en dólares. | El inicio usa el ancla cuando existe, como la billetera. | `packages/utils` |

**Validación:** `pnpm check-types`, las pruebas nuevas y las suites de `@tricigo/utils` y del pasajero tocadas. En el teléfono, cuando la sesión de marketing lo libere.
