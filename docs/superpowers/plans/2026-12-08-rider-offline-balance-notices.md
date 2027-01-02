# Rider: sin conexión, saldo que no alcanza y avisos de búsquedas viejas (TG-91, TG-81, TG-80)

Fecha: 2026-12-08. Rama `claude/rider-offline-balance-notices-a6c069`. Sin SQL, sin cambios nativos: sale por OTA o en la 2.0.0.

## TG-91 (sin conexión)

1. **Pedir un viaje sin red decía «Sesión expirada».** `createRide` pedía el usuario al servidor con `auth.getUser()`; sin red devuelve un usuario vacío y se lanzaba `AuthError` (401), que `getErrorMessage` convierte en «Sesión expirada».
   - `packages/api/src/services/_caller.ts`: `requireCallerId()` sigue preguntándole a GoTrue (`getUser()`), pero si GoTrue no contestó (`AuthRetryableFetchError`) lanza `NetworkError` (status 0, que `getErrorMessage` ya muestra como «Sin conexión a internet»); si contestó que no hay sesión, `AuthError`. No se cambió a `getSession()`: la revisión de acceso mostró que `getUser()` es lo único en la app que frena a una cuenta recién bloqueada (PostgREST no mira si la sesión sigue viva).
   - `createRide` usa `requireCallerId`; la rama del experimento de precio de `getLocalFareEstimate` usa `currentCallerId()` (sesión en memoria, nunca lanza).
   - La pantalla de pedir viaje (cliente) muestra el error de pedir el viaje debajo del botón, no solo en un Toast: el Toast no se veía sobre la hoja de reserva (TG-91 y el comentario de TG-81).
2. **Saldo 0 TC al abrir sin red.** El saldo del inicio arrancaba en `useState(0)` y el error se tragaba. Ahora arranca en «sin datos», se guarda el último saldo leído por usuario (`apps/client/src/hooks/useHomeBalance.ts`, AsyncStorage, clave `@tricigo/last_balance:<id>`) y `BalanceHeroCard` muestra el último conocido con la nota «Último saldo conocido. Sin conexión.», o «—» con «Sin datos de saldo. Revisa tu conexión.». Se vuelve a leer al volver a la pantalla y al volver la app al frente (`useRefreshOnFocus`).
   - El saldo guardado se borra al cerrar sesión (`clearLastBalances`, en el `SIGNED_OUT` de `useAuth`) y se vuelve a leer si cambia la cuenta.
   - La pestaña Billetera no se toca acá: sus errores de carga los cubren #1274 y #1278, que están abiertos sobre esos archivos.
3. **Cartel «Sin conexión».** Respeta el margen de la barra de estado. Cuando un pedido a Supabase no tiene respuesta (sin red o por el timeout de `makeTimeoutFetch`), `setNetworkFailureListener` avisa y la app vuelve a medir la conexión enseguida (`NetInfo.refresh()`, como mucho una vez cada 5 s), en vez de esperar la próxima medición de NetInfo (hasta 60 s). Un pedido que no llegó al servidor también se convierte en `NetworkError` en `createRide` (`isPostgrestTransportError`: postgrest-js resuelve con `code: ''` en vez de rechazar).
4. **«Ampliando la búsqueda…» sin red.** Sin conexión, la pantalla de búsqueda dice «Sin conexión. Seguimos buscando unos minutos; verás al conductor cuando vuelva la red.» (el servidor cancela la búsqueda a los 10 minutos sin noticias de la app) y no sale el aviso «Ampliando la búsqueda de conductores».
5. **Tilde ✓ en un mensaje en cola.** Un mensaje en cola muestra un reloj y «En cola».

## TG-81 (TriciCoin sin saldo)

- Regla única en `@tricigo/utils` (`walletCoversFare`): la misma de siempre, el saldo tiene que cubrir la tarifa con un 20 % de margen.
- App y web: con TriciCoin elegido y un saldo que no alcanza, aviso fijo arriba del botón «No tienes saldo suficiente. Recarga o paga en efectivo.» con «Recargar» y «Pagar en efectivo». El botón de pedir sigue activo: al tocarlo se lee el saldo de nuevo y decide (si entró un regalo o una recarga mientras tanto, el viaje se pide). Sin saldo leído no hay aviso (decide el chequeo al pedir, que ahora también se ve en pantalla). Un pedido que falla vuelve a leer el saldo, y cambiar el método de pago borra el motivo de abajo del botón.
- Web: al pedir ya no manda a `/wallet` sin decir nada; muestra el mismo aviso.
- Nombre único de la moneda: Eduardo eligió «TriciCoin» (2026-12-08), en esta misma rama.
  - Los formateadores de `@tricigo/utils` usan `TRICICOIN_NAME`; la tarjeta de saldo, el aviso de migración y los textos es/en/pt de pasajero, conductor, web y comunes dicen «TriciCoin». Los textos legales conservan «créditos» (definen TriciCoin como crédito prepago, no dinero).
  - Conductor: solo archivos que las ramas abiertas del conductor no tocan. El valor por defecto de `useDriverRide.ts` (que edita `claude/driver-offline-trip-actions-9e6b2c`) queda igual; su texto sale de la clave nueva `common.insufficient_balance_detail`.
  - La tarifa por km del conductor decía «TRC/km» con un valor en dólares: ahora «USD/km».
  - Fuera: el panel admin, los encabezados del CSV de historial (`historyExport.ts`, que toca `claude/tg97-driver-earnings-stats-e1d671`), la moneda dibujada (hace falta arte nuevo) y los textos de la tienda.

## TG-80 (aviso de una búsqueda vieja)

- `rideStatusEffects.ts`: una cancelación con más de 15 minutos (reloj del servidor, `canceled_at`) no se anuncia: el vigilante limpia la pantalla sin Toast ni notificación local.
- `searching_abandoned` dice el motivo real: «Cancelamos tu búsqueda» / «Saliste de la app o te quedaste sin conexión. Pídelo de nuevo cuando quieras.» (claves `ride.search_abandoned_*`). Un viaje programado conserva «No encontramos conductor» (`ride.search_expired_*`): el servidor lo cierra 10 minutos después de su hora aunque la app esté abierta (00407).
- Web: no tiene este aviso (la búsqueda web no anuncia cancelaciones del servidor), no aplica.

## Pruebas

- `packages/api`: `createRide` sin red lanza `NetworkError`; sin sesión o con la sesión revocada, `AuthError`; un INSERT que no llegó, `NetworkError`. El aviso de falla de red del fetch no salta con un 429 al renovar el token.
- `@tricigo/utils`: `walletCoversFare`.
- Cliente, `rideStatusEffects`: cancelación vieja sin aviso; `searching_abandoned` con el texto nuevo; un viaje programado conserva «No encontramos conductor».
- Pantallas (`@tricigo/screen-test`): pedir sin red muestra «Sin conexión» y no «Sesión expirada»; inicio sin red con saldo guardado y sin saldo; cerrar sesión borra el saldo guardado; TriciCoin sin saldo muestra el aviso, el toque no pide el viaje y «Pagar en efectivo» cambia el método; si entra saldo con el aviso a la vista, el toque pide el viaje; web `/book` con TriciCoin sin saldo.
