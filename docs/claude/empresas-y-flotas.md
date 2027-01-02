# Empresas, Negocios y flotas

> Parte de [`CLAUDE.md`](../../CLAUDE.md), que tiene las reglas de siempre y el índice. Una lección nueva de este tema va aquí, con su título en ese índice.

### Flotas: una invitación revisada queda congelada para su dueño (00600, verificado 2026-09-25)

**Regla:** mientras una invitación de `fleet_members` está en `pending_review`, el dueño de la flota puede editarla. Cuando el admin ya la revisó (cualquier otro estado: `approved`, `pending_signup`, `rejected`, `active`, `inactive`), `tg_fleet_members_protect` le revierte al dueño lo que el admin revisó y la flota: `driver_phone`, `driver_name`, `driver_email`, `driver_license_number`, `driver_id_number`, `license_doc_path` y `fleet_id`. `rejected_reason` es texto del admin, así que el dueño no puede cambiarlo en ningún estado. Los admins, las llamadas sin JWT (service role, migraciones, GoTrue) y quienes escriben con `app.trusted_fleet_update` siguen como antes.

**Por qué:** todos los caminos que vinculan una invitación a una cuenta (el alta, la confirmación del teléfono de la 00598, el relink del admin, el backfill) leen una fila aprobada y sin vincular como "el admin aprobó a esta persona con este número". Antes de la 00600, el dueño podía cambiar el número después de la aprobación, y el alta de ese número nuevo entraba a la flota sin que nadie lo revisara (reproducido con los cuerpos vivos).

**Es silencioso, igual que con `status`:** el UPDATE del dueño responde OK y no cambia nada. Para cambiar a un conductor ya revisado, el dueño lo borra y lo invita de nuevo, y la fila nueva vuelve a revisión. Una pantalla futura de "editar conductor" tiene que ofrecer eso y no un UPDATE: con un UPDATE parecería que guarda y no guardaría. Hoy ese camino tampoco existe en la app: `fleetService` no tiene método para borrar un miembro, y `submitFleetRequest` ignora un teléfono que la flota ya tiene. Otro efecto: mover una fila revisada a una flota que no es del dueño antes daba error de RLS; ahora responde OK y no cambia nada.

**Lo que no cubre (pendiente):**
1. La ventana *durante* la revisión. **Cerrado por #1040 (2026-09-27):** `approveMember`/`rejectMember` solo escriben si la fila sigue en `pending_review` con cada valor que el admin vio; si no, lanzan `FLEET_MEMBER_CHANGED` y el panel recarga. Ver «Una decisión del admin se liga a la fila que vio», en la sección del sweep de contrato.
2. El archivo de la licencia. **Cerrado por #1032 (2026-09-27):** `storage-upload` solo deja subir a `fleet-docs/<corp>/<miembro>/…` a los gestores de la cuenta mientras el miembro está en `pending_review` (después responde `409 member_reviewed`), y bajo ese prefijo nunca reemplaza un archivo, para nadie. Ver el guardrail (4) de la sección de Storage.
3. Mover la flota entera a otra empresa del mismo dueño (`driver_fleets.corporate_account_id`). **Cerrado por 00609 (2026-10-06):** desde que el dueño crea la flota, `tg_driver_fleets_protect` (BEFORE UPDATE en `driver_fleets`) le revierte siempre `corporate_account_id` **y `id`**, así que una flota queda en la empresa para la que se creó. Congelar solo la empresa no alcanzaba: los conductores apuntan al `id` de la flota, y `fleet_members_fleet_id_fkey` es `ON UPDATE NO ACTION`, que acepta cambiar una clave referenciada si otra fila la vuelve a ocupar antes de que termine la sentencia. Un solo UPDATE, o un upsert en lote de PostgREST, le daba a la flota un `id` nuevo y dejaba que una flota vacía de otra empresa tomara el viejo, con los conductores revisados adentro (reproducido como el dueño, a través de RLS). Es silencioso, como el resto: el UPDATE responde OK. Mover la flota a la cuenta de otra persona, que antes daba error de RLS, ahora tampoco cambia nada. Los datos descriptivos (nombre, ciudad, tipos de vehículo, zonas, horario, cantidades y notas) siguen editables: solo se muestran en pantalla, como en FleetReview, y nada del servidor los lee: las dos funciones de la base que leen `driver_fleets` (`find_best_drivers` y `accept_ride_v2`) y la Edge Function `storage-upload` usan solo `id` y `corporate_account_id`. Ningún flujo de la app cambia la empresa ni el `id`: el upsert de `submitFleetRequest` busca la flota por `corporate_account_id` y no manda `id`. La 00609 se niega a reemplazar una función o un trigger con esos nombres si no los escribió ella (cuerpo md5 `8ba548f4…`). Ensayo: `supabase/tests/00609/run.sh`.

**Si hay que volver a tocar `tg_fleet_members_protect`:** partir del cuerpo vivo (`pg_get_functiondef`), no del texto de la 00435, que en prod no tiene los comentarios de git. Cuerpos conocidos: el previo a la 00600 (md5 `8b0d07af…`) y el de la 00600 (`2b65b4b8…`). La 00600 se niega a reemplazar un cuerpo que no conoce; conviene que la próxima migración haga lo mismo. Ensayo: `supabase/tests/00600/run.sh`. Si la 00598 está en el checkout, o si se pasa `M598=<ruta>`, también corre la prueba combinada en los dos órdenes.

### Flotas: la solicitud y cada cambio del dueño se guardan enteros, una vez y en orden (00885, TG-18)

Las apps y la web guardaban una solicitud en tres llamadas (empresa, flota, conductores) y después adivinaban por las filas qué había llegado. Cinco rondas de la revisión cruzada de #2229 encontraron lo mismo con otra forma: una respuesta perdida o un pedido que llega tarde.
- **`submit_fleet_request`** guarda todo en una transacción. El id de la solicitud se guarda en el teléfono o en el navegador antes de enviar (`createFleetRequestSubmission`), y lo que llegó no se vuelve a escribir nunca: responde `sent`, `sent_before` (llegó con otros datos, o la persona ya tiene una flota que no fue rechazada) u `over` (rechazada: la siguiente lleva otro id). **Una persona tiene una flota a la vez.**
- **`change_fleet`** hace todo lo demás: los datos de la flota (con el nombre de su empresa), invitar o corregir a un conductor, la foto de su licencia y quitarlo.
- **`driver_fleets.last_change` es la versión de la flota, con sus conductores.** Cada cambio lleva su propio id y las versiones sobre las que se hizo; se escribe solo si la flota sigue en una de ellas, y entonces su id pasa a ser la versión. Una copia vieja que llega tarde siempre está sobre una versión vieja: no escribe nada y responde `changed`.
- **El servicio recuerda qué versiones conoce** (`changeFleet` en `fleet.service.ts`): la que leyó y cada cambio que mandó, haya tenido respuesta o no. Un cambio hecho desde otro lado da `FLEET_CHANGED`. Lo que depende de lo que muestra la pantalla (los datos, quitar a un conductor, su foto) manda la versión que se ve (`fleet`) y se rechaza hasta que la pantalla muestre la de ahora; el formulario de datos toma entonces lo nuevo y conserva lo escrito (`rebaseFleetEditForm`).
- **Una escritura nueva del dueño sobre una flota va por `change_fleet`**, nunca directo a las tablas. Lo que escriben directo las apps instaladas (1.8.1) y el panel también cambia la versión (`tg_fleet_written`); una revisión de TriciGo no.
- **Salir de una flota dos veces es salir una** (`leave_fleet`): antes, la copia tardía sacaba al conductor también de la invitación nueva. Cuerpo tras 00885: `4c23e499…`.
- **Un límite conocido que puede deshacer lo que hizo una persona no se anota: se cierra.** La copia tardía estaba escrita como límite en el PR y fue el bloqueo de la ronda siguiente.
- **Sin la 00885 los formularios no guardan nada y lo dicen:** va antes del merge. Qué pasa con cada operación que llega tarde: `docs/features/fleet.md`. Ensayo: `supabase/tests/00885/run.sh`, que corre los casos tardíos otra vez sin la comparación de versiones y exige que fallen. **Estado:** sin aplicar en prod.

### Fleet membership 3-way gate (corporate)

**Verificado en migraciones 00336 + 00337.**

Para gates donde "solo drivers de la flota del corporate":

```sql
-- 3-way check defensive:
SELECT EXISTS (
  SELECT 1
  FROM corporate_accounts ca
  WHERE ca.id = v_corporate_account_id
    AND ca.is_fleet_owner = true
    AND EXISTS (
      SELECT 1 FROM fleet_members fm
      JOIN driver_fleets df ON df.id = fm.fleet_id
      WHERE df.corporate_account_id = ca.id
        AND fm.status = 'active'
        AND fm.driver_id IS NOT NULL  -- KEY: skip pending_signup
    )
) INTO v_use_fleet_restriction;
```

**Falsos negativos defensivos**: si el corp NO es fleet_owner, o NO tiene members activos, la gate se desactiva silenciosamente. Esto evita romper service mid-setup (corp recién creada sin drivers asignados todavía).

**FK schema importante**: `fleet_members.driver_id` referencia `users.id`, NO `driver_profiles.id`. En el JOIN final, usar `fm.driver_id = dp.user_id` (NO `dp.id`).

### Empleados de una empresa: quitar, volver a agregar y proteger a quien la creó (00675, 2026-11-05)

Hasta la 00675, todo UPDATE o DELETE sobre `corporate_employees` fallaba con `42P17 infinite recursion detected in policy`, para el admin de la empresa y para el de la plataforma: "quitar empleado" nunca funcionó. Sus dos políticas de escritura leían la propia tabla, y Postgres las reescribe con las políticas de SELECT de esa tabla; una de ellas tiene una subconsulta (sobre `users`), y a una tabla con subconsultas en sus políticas no entra dos veces. La 00087 lo había arreglado solo para SELECT.

- **Una política no lee su propia tabla: pregunta a una función SECURITY DEFINER** (`is_corp_admin`). Esa función corre como dueña de la tabla y no pasa por las políticas.
- **Para cambiar una política sin `DROP`:** `ALTER POLICY … USING (…) WITH CHECK (…)` reemplaza la expresión. Por MCP entra sin esperar aprobación, y re-aplicarla no cambia nada.
- **Quitar es `is_active = false`.** La fila queda para los reportes, y la clave (empresa, usuario) sigue ocupada. Por eso `addEmployee`, al recibir 23505, le devuelve esa fila a un ex empleado con el rol elegido ahora. Si la persona está activa no cambia nada y lanza `EMPLOYEE_ALREADY_EXISTS`. PostgREST no puede hacer upsert: la clave es un índice parcial (00657).
- **RLS responde 0 filas sin error a quien no administra la empresa,** y lo mismo pasa con una lista vieja: al eliminar su cuenta, la fila de la persona se mueve a `…0099`. `removeEmployee` pide `.select('id')` y en ese caso lanza `CORPORATE_EMPLOYEE_NOT_REMOVED`.
- **A quien creó la empresa no se lo puede quitar** (`trg_corporate_employees_protect_creator`): la empresa paga con su billetera, y un segundo admin lo dejaría afuera de su propia plata. Con JWT, solo un admin de plataforma puede sacarle el rol, quitarlo, borrar su fila o moverla. Sin JWT pasa (eliminación de cuenta, cascada desde la empresa). El error trae DETAIL `corporate_creator_protected` y el texto en español; `removeEmployee` lo convierte en `AppError`. Las pantallas tampoco muestran el botón en esa fila.
- **Los viajes de quien se quita los decide la base (00855, TG-492, regla de Eduardo del 25/12), no la pantalla.** Con conductor, el viaje sigue y lo paga la empresa. Sin conductor (buscando o programado), se cancela con el motivo `company_no_longer_pays`, se libera el saldo y la persona recibe un push y un SMS; nunca pasa a pagarlo ella. Lo mismo si la empresa deja de estar aprobada.
  - Corre en los triggers de `corporate_employees` y `corporate_accounts`, así que cubre el UPDATE directo de la app 1.8.1.
  - **Quien le ofrece o le da un viaje que busca a un conductor pregunta antes `_refuse_unpaid_company_ride(ride)`**, como `dispatch_ride` y `accept_ride_v2`: si ya nadie lo paga, lo cancela ahí mismo. Así, si el conductor cancela después de la baja, no le suena a ningún otro. El trigger `rides_company_still_pays` (DETAIL `corporate_no_longer_pays`) y la tarea `cancel-unpaid-company-rides`, cada minuto, son la red.
  - Si el conductor solo perdió la señal (00686), el viaje lo espera los 15 minutos de siempre (`_ride_silent_driver`), sin ofrecerse a nadie.
  - Quien quita lee antes los dos números (`corporate_open_rides`), y `remove_corporate_employee` no quita a nadie si cambiaron: responde `rides_changed` y la pantalla pregunta otra vez.
  - Una parada que esa persona agrega a su viaje en curso se rechaza desde la 00834 (§ "Paradas"). Antes se guardaba sin recargo.
  - Cuerpos tras 00855: `dispatch_ride` `6295e36f…`, `accept_ride_v2` `e99d4ae1…`, `notify_ride_status_change` `80550451…`, `notify_ride_status_sms` `025b1e95…` (parte del de la 00819, que va antes), `_missed_rider_summary` `e15e0274…` y `grant_missed_ride_apologies` `2f1219b7…`. Una migración que los redefina parte de estos y conserva sus líneas `-- 00855`. Ensayo: `supabase/tests/00855/run.sh`. **Estado:** aplicada en prod el 2026-12-26 (`20261226021226`).

Ensayo: `supabase/tests/00675/run.sh` (RED: 29 fallos con la recursión; GREEN 56/56, aplicada dos veces, con 11 pruebas negativas y una copia CRLF). Ensayada en prod dentro de un bloque revertido, con los triggers reales.

**Estado: aplicada en prod el 2026-11-05** por MCP (`20261105122829`). Verificado por objeto: cuerpo `61ee78d1…/693` sin retornos de carro, las dos políticas nuevas y el trigger activo. Probado después en un bloque revertido: el segundo admin quita y vuelve a agregar a un empleado, y se le rechaza quitar a quien creó la empresa. La app del pasajero necesita un OTA: hasta entonces, en la app quitar funciona, pero volver a agregar a alguien responde "ya es empleada" y la ✕ sigue en la fila de quien creó la empresa.

### Personas de un negocio del piloto: entran con una invitación (00842, TG-444)

En una empresa del piloto de Negocios (00840) nadie agrega a una persona directamente: el administrador invita un número desde `/profile/corporate` y la persona dice que sí. Una empresa común sigue agregando como siempre. Ensayo: `supabase/tests/00842/run.sh`.

- **`business_invitations` es una tabla-candado.** Se escribe solo con `create_business_invitation`, `revoke_business_invitation` y `answer_business_invitation`, y se lee con `get_business_invitations` (administradores de la empresa) y `get_my_business_invitations` (quien puede responder). El servicio es `businessService` (`@tricigo/api`).
- **La invitación es de quien confirmó ese número con un código** en el momento de responder (`_user_id_by_verified_phone`, 00598), nunca de `users.phone`. El administrador recibe la misma respuesta haya o no una cuenta con ese número.
- **Lo que vale lo dice `_business_invitation_state()`, no la columna `status`:** una `pending` ya no vale a los 7 días, ni cuando quien la mandó dejó de ser administrador, fue bloqueado o borró su cuenta.
- **`invited_by` y `answered_by` son `ON DELETE CASCADE` a propósito.** Al borrar una cuenta, `anonymize_user_references` pasa su fila de `corporate_employees` a `…0099`, que queda como administrador activo: una invitación que pasara con ella seguiría abierta. **Una tabla nueva que dependa de que alguien siga siendo administrador tiene el mismo problema.**
- **Límites:** 50 invitaciones por empresa y día, 3 por número y empresa en 30 días. Las filas se borran a los 31 días (tarea `prune-business-invitations`).
- **No sale ningún SMS:** el administrador le escribe a la persona por WhatsApp con el texto que arma la página. Quien ya tiene cuenta recibe además un push (etiqueta `business-invitation`), que no lleva nada escrito por la empresa.
- **Aceptar solo suma a la persona.** No le da permiso para pedir envíos ni forma de cobrarle al negocio.

### Locales y permiso para pedir de un negocio del piloto (00843, TG-444)

- **`business_pickups` son los locales donde recoge el conductor.** Un local es una sucursal con su punto: dos puertas son dos locales. Los escribe por RLS un administrador del negocio, solo en las columnas que tiene otorgadas, y los lee quien trabaja ahí. Un local nunca se borra: sale de uso con `is_active = false`, porque un envío puede apuntar a él. No tiene relación con los lugares aliados (`partner_places`).
- **`corporate_employees.can_book` dice quién puede pedir envíos.** Empieza en no para todos, también para quien creó la empresa. No sale del rol: lo marca un administrador, y puede marcarse a sí mismo. `trg_corporate_employees_booking_permission` lo apaga cuando la persona entra, sale o vuelve, y rechaza a cualquier otro que lo quiera encender (el equipo de TriciGo incluido) o a una empresa fuera del piloto.
- **`is_corp_admin()` pide una cuenta activa desde la 00843,** en todas las empresas: un administrador bloqueado conserva su sesión hasta una hora y todavía podía dar permisos o nombrar administradores. Cuerpo `0ea8240d…`; una migración que la redefina parte de ese.
- **Un empleado del piloto ya no lee su fila de `corporate_employees` ni la de la empresa,** donde están el presupuesto y lo gastado. Lo que puede saber sale de `get_my_businesses()`: nombre, estado, rol y si puede pedir. Una app instalada simplemente no le lista ese negocio. Un administrador y las empresas comunes leen como siempre.
- **Quien cobre un envío (S7, 00846) lee la membresía (`is_active` y `can_book`) y el local (`corporate_account_id` e `is_active`) con `FOR SHARE`, antes del dinero.**
- En la web, `PlaceForm` no guarda un texto sin punto. Un toque en el mapa a 150 m o menos de la dirección mueve solo la puerta; más lejos es otra dirección. Ensayo: `supabase/tests/00843/run.sh`.

### `/negocios`: pedir un envío de un negocio del piloto (TG-446, 2027-01-01)

Plan: `docs/superpowers/plans/2027-01-01-tg446-negocios-page.md`.
- **El borrador es de una persona y un negocio** (las dos `key` de `ShipmentDesk` y `NewShipment`). Un dato nuevo del envío va ahí dentro, o aparece en la tienda siguiente.
- **Un pedido sin respuesta se repite con la misma clave y los mismos datos,** guardados en `sessionStorage` (`shipmentRequest.ts`) hasta que el servidor conteste. Solo un `AppError` 400 de `businessDeliveryService.book` dice que no se pidió nada. La clave se olvida solo con el envío, con ese 400 en el primer intento o con la respuesta de `settleRequest`; buscarlo en una lista de viajes no prueba nada. Otro envío en curso tampoco, ni que entre otra cuenta: se borran el nombre y el teléfono, pero la clave queda sola (`parkedRequest`) hasta que esa persona vuelva. Todo pasa por `settle()` en `shipmentRequest.ts`.
- **El vencimiento del precio se cuenta desde que se pidió,** no contra `expires_at`: un navegador no lee la hora del servidor, y el reloj de la tienda puede ir una hora adelantado.
- **La dirección de un cliente de la tienda no queda en los recientes del navegador** (`AddressAutocomplete recents={false}`).
- Ningún menú enlaza la página: solo `/profile/corporate`, a la gente de un negocio del piloto.
- **El historial lo filtra y lo pagina el servidor** (00872, `ShipmentList.tsx`). Nunca filtrar en el navegador una página como si fuera todo.
- **Repetir un envío solo llena el formulario:** la persona ve el destino anterior en el mapa y lo confirma, y el precio y la clave son nuevos.
- **Un CSV para Excel en español se separa con punto y coma** (`shipmentsCsv.ts`); con comas queda todo en una columna.

### Envíos de un negocio: quién los ve, los sigue y los cancela (00872, TG-446)

- **Quién responde por un envío lo dice `_ride_contact(viaje, customer_id)`**, no `rides.customer_id`: quien lo pidió, mientras trabaje en el negocio; si se fue, la persona que nombró un administrador (`business_holds.followed_by`); si no, un administrador. Se calcula cada vez, así que no hay nada que correr cuando alguien se va. De un viaje sin reserva es su pasajero. **Un aviso nuevo de un viaje, o una función que dé el teléfono del pasajero, usa `_ride_contact`.**
- **Quien dejó el negocio no lee ni escribe ese viaje:** lo cierran la política restrictiva `r_business_requester_left`, el trigger `trg_rides_business_requester_left` y ocho funciones. **Una función SECURITY DEFINER nueva que lea un viaje por `customer_id = auth.uid()` suma `AND NOT public._business_requester_left(id)`:** ahí la política no corre.
- **La tienda usa cinco funciones** (`businessDeliveryService` en `@tricigo/api`): `get_business_shipments`, `get_business_shipment`, `hand_over_business_shipment`, `manage_business_link` y `cancel_business_shipment`. Un administrador ve todo y lo cobrado; un empleado, lo que pidió o sigue, sin lo cobrado; nadie, un saldo.
- **Cancelar va atado al estado que mostró la pantalla,** solo antes de recoger. Quien lo pidió cancela con las reglas de `cancel_ride`; si lo hace otra persona del negocio, nadie pierde estrellas.
- **La búsqueda de un envío no depende de la página abierta:** `cleanup_orphan_searching_rides` no lo toca y `expire_business_searches()` (cada minuto) lo cancela a los `business_search_minutes` (60), contados desde que empezó o desde que un conductor lo dejó. **Una tarea que elige filas y después las bloquea vuelve a mirar todas las condiciones con la fila bloqueada, en otra sentencia** (`_business_search_is_over`): la que toma el bloqueo lee las demás tablas como estaban antes.
- **Un pedido sin respuesta lo cierra el servidor, por su clave:** `settle_business_request()` (`settleRequest` en `@tricigo/api`) devuelve su envío, también terminado, o cierra la clave para que una copia tardía no pida nada (`business_request_closed`). Nunca se busca en las listas: un envío que termina entre dos consultas no está en ninguna, y la página pedía otro. Las claves cerradas se borran a los 30 días (tarea `prune-business-closed-requests`, cada hora).
- Parchea 16 funciones con verja md5 (también `book_business_delivery`); una migración que redefina una conserva sus líneas `-- 00872`. Ensayo: `supabase/tests/00872/run.sh`. **Estado:** aplicada en prod el 2027-01-01 (`20270101223607`).

### Un paquete de un negocio que se recogió y no se entregó (00873, TG-447)

Contrato: `docs/superpowers/specs/2026-12-25-tg5-undelivered-parcel-contract.md`. Un envío del piloto es un viaje con fila en `business_holds`. Ensayo: `supabase/tests/00873/run.sh`.

- **Con el paquete a bordo nadie cancela** (`parcel_on_board`): `cancel_ride`, `admin_cancel_ride` y, para cualquier otro camino, `trg_rides_business_on_board`. Una función nueva que termine uno de estos viajes sin entregarlo lo completa y lo cobra entero, con `app.business_parcel_end` puesto solo alrededor de su cobro.
- **La devolución es otro viaje.** `authorize_business_return` reserva el precio y la tarea `run-business-parcels`, sin sesión, hace el cambio en una transacción. Con la sesión de una persona, los triggers de `rides` lo deshacen.
- **Lo que un negocio debe sale de `_business_pending()`:** lo pendiente de `business_extras` más lo comprometido (esperas ya hechas y vueltas autorizadas), siempre con su cuenta `corporate_cash` bloqueada. Una función nueva que le preste dinero a un negocio pregunta ahí.
- **Al llegar al límite, los pedidos se cierran hasta pagar todo:** lo recuerda una marca en cada deuda sin pagar (`business_order_blocks`), que escribe solo `_business_block()`. Una función nueva que le sume deuda a un negocio o le baje el límite la llama después; una que le quite deuda o le suba el límite, antes, porque la espera de un conductor en la tienda cuenta mientras corre y llena el límite sola. Si no, un pago parcial abre los pedidos con deuda. Nadie borra marcas: la de una deuda pagada no vale. **No volver a una marca del negocio:** si un envío se cancelaba mientras se pagaba todo, quedaba cerrado sin deber nada.
- **El rastro (`business_parcel_events`) se borra un año después de cerrado el envío** (`prune_business_parcel_events()`), salvo con una disputa sin cerrar o dinero sin cobrar o sin pagar. Si hay una disputa lo dice `ride_disputes`, nunca `rides.status`: la app cambia el viaje en otro pedido. Lo que una pantalla muestre de un envío viejo va en `business_parcels`, como `failed_contacts`.
- **Orden de bloqueos:** viaje, `business_parcels`, devolución, fila del piloto, cuentas por id, extras.
- **Un aviso al equipo sobre el viaje de una cuenta de prueba empieza con «[Prueba] »** (00879, `users.is_test` de quien lo pidió). Los de un paquete salen todos por `_business_parcel_tell_team()`, y el de un reclamo, de `open_business_claim()` (00875, que va antes de la 00879).
- **Nadie lee «entregado» de un paquete que no se entregó:** el push, el SMS y el recibo preguntan a `_business_parcel_news()`. Un aviso nuevo al terminar un envío también.
- **Las pantallas tampoco:** en la tienda el estado sale de `shipmentBadge()` (`shopParcel.ts`), que dice «Terminado» si no se pudo leer el paquete. Un viaje `completed` de un negocio, solo, no prueba que se entregó.
- **Una devolución es el envío sin local** (`pickup_id` vacío). En la lista de S9 su `fare_cup` es lo que se reservó, no su precio: el precio está en la ida (`return.fare_cup`).
- **Una página de la web que se vuelve a leer sola usa `useReadEvery`** (`lib/useRead.ts`), nunca un `setInterval` con `reload()`: cada `reload()` descarta la respuesta que venía, y con una red más lenta que el reloj la tienda no veía nunca el problema. Un paquete que no se pudo leer se dice y se sigue pidiendo, también con el viaje terminado.
- **Un problema que el conductor contó por teléfono no está en esa lista:** se pasa a soporte desde la ficha del viaje (`RideParcel`).
- **El equipo decide en `/undelivered-parcels`** (capacidad `parcels.act`: operador y admins). Lo que debe un negocio se ve en su ficha; el límite lo cambia solo un super admin, y pagar, solo un administrador del negocio.
- Parcha diez cuerpos vivos; una migración que los redefina conserva sus líneas `-- 00873`. Exige la 00870 (la devolución tiene el clima de donde se recoge el paquete, no el del local) y la 00872 (quién sigue un envío y los cuerpos que deja), y va después de la 00868: ninguna de las tres puede ir después de esta. **Estado:** aplicada en prod el 2027-01-01 (`20270101232700`).

### Corregir lo que se le cobró a un negocio, sus disputas y sus reclamos (00875, TG-447)

- **Bajarle el cobro a un negocio pasa siempre por `_business_correct()`:** la llaman `admin_correct_business_charge` (solo admins) y `process_dispute_refund` cuando el viaje es un envío del piloto. Nunca con `admin_adjust_wallet` ni con un asiento propio.
- **Primero perdona lo pendiente y después devuelve al saldo.** El conductor conserva lo suyo y el cobro original no se toca: la corrección lo señala (`business_corrections.corrects_transaction_id`). Nunca puede pasar de `_business_cost()`, lo que el envío cuesta hoy.
- **`business_extras.paid_cup` incluye lo perdonado.** Lo que el negocio pagó de verdad es `paid_cup - forgiven_cup`; lo que debe, `amount_cup - paid_cup`.
- **Perdonar una parte de lo pendiente no abre los pedidos** si estaban cerrados; perdonar todo sí, igual que pagar (`_business_block()` antes de perdonar; nada después).
- **El sí a un extra es pagarlo** (`pay_business_pending`, 00873). Hasta entonces no cuenta como ganado: un informe nuevo que sume `ride_pricing_snapshots.commission_amount` resta `amount_cup - paid_cup + forgiven_cup` y lo devuelto de cada envío (la suma de `business_corrections.refunded_cup`), como los tres que cambian la 00875 y la 00879.
- **Un reclamo es del envío (`business_claims`), no de quien lo escribió:** lo lee quien puede seguir ese envío (`_business_access`), y los de cobros, solo un administrador. Responderlo no mueve dinero.
- **Un reclamo abierto conserva el rastro del paquete,** el de la ida y el de la vuelta: la 00875 lo agrega a `prune_business_parcel_events()`. Uno cerrado pierde sus dos textos a los 730 días con el viaje (`anonymize_old_rides()`, 00879), y con ellos el motivo de cada corrección y sus copias en `admin_actions`. Van como `'ANONYMIZED'`, nunca vacíos: un CHECK exige la respuesta.
- **Un aviso con tope de destinatarios pone primero a quien tiene que actuar** (`ORDER BY (e.user_id = …) DESC`): ordenado solo por id, el responsable del envío podía quedar fuera.
- Parcha siete cuerpos con verja md5; una migración que los redefina conserva sus líneas `00875`. Va después de la 00872 y la 00873. Ensayo: `supabase/tests/00875/run.sh`. **Estado:** aplicada en prod el 2027-01-01 (`20270102010219`).

### Flotas: cómo queda vinculada una invitación (00598, verificado 2026-09-25)

**Estado:** aplicada en prod el 2026-09-27, después de la 00599, la 00600 y la 00601, y ninguna de ellas redefine nada de la 00598. Los cuatro cuerpos de prod coinciden byte a byte con git. La prueba combinada de `supabase/tests/00600/run.sh` pasa en los dos órdenes.

**Regla:** una fila de `fleet_members` pasa a `status='active'` con `driver_id` solo hacia **la única cuenta activa que confirmó ese número por OTP** en `auth.users`. Se evalúa en los tres momentos que pueden volverlo cierto, siempre por teléfono normalizado:
1. **Confirmación:** `on_auth_user_phone_confirmed` (AFTER UPDATE ON **`auth.users`**). Actúa cuando un número queda recién confirmado para una cuenta: la primera confirmación, o un número nuevo en una cuenta que ya estaba confirmada. Reconfirmar el mismo número no cuenta. **Acá se vinculan en la práctica las cuentas nuevas:** el `createUser` de `verify-otp` hace el INSERT sin confirmar y confirma en un UPDATE aparte. `link-phone` y el heal de `verify-otp` llaman a `updateUserById`, que ejecuta `ConfirmPhone` **antes** que `SetPhone` (`supabase/auth`, `internal/api/admin.go`).
2. **Alta:** `auto_link_fleet_member_on_signup` (AFTER INSERT ON `public.users`, disparado por `handle_new_user`). Solo vincula si el número ya viene confirmado en el INSERT. Como GoTrue inserta antes de confirmar, este camino casi nunca vincula; está para que el alta no vincule un número sin confirmar.
3. **Aprobación:** `trg_fleet_members_set_driver_on_approval` (BEFORE INSERT OR UPDATE OF status). Actúa cuando la invitación **pasa a** `approved`/`pending_signup`. Una fila que ya estaba aprobada no se vuelve a mirar, así que editarla después no vincula a nadie por este camino. Además, desde la 00600 el dueño de la flota no puede cambiar una invitación que el admin ya revisó; un admin sí.
4. **Manual:** `relink_fleet_member_for_existing_driver` (solo admin; ninguna pantalla lo llama todavía, así que por ahora es solo SQL). Cubre lo que la regla deja afuera: un número nunca confirmado, una cuenta reactivada después de aprobar, o dos cuentas con el mismo número.

Los tres caminos automáticos solo tocan invitaciones `approved`/`pending_signup` que no tienen `driver_id`. Una invitación sin revisar, rechazada o que ya nombra a otra persona no se toca.

Los ensayos repiten las escrituras de GoTrue sentencia por sentencia (INSERT y después UPDATE; `ConfirmPhone` y después `SetPhone`). Un UPDATE único que haga las dos cosas deja sin probar el camino del que depende `link-phone`.

**`public.users.phone` no prueba nada.** No es único, y hasta la 00599 su dueño podía escribir ahí cualquier número por PostgREST, sin OTP (grant de columna, `users_update_own`, y `tg_users_protect_admin_fields` no lo cubría). Desde la 00599 solo puede poner el número que su cuenta confirmó, pero `handle_new_user` sigue copiando el de `auth.users` al crear la cuenta, esté confirmado o no. Por eso el trigger de confirmación vive en `auth.users` y no en `public.users`. En `public.users`, antes de la 00599, cualquiera podía cambiar su número a otro y volver a ponerlo, sin OTP, y dispararlo (ensayo C5).

La fuente confiable es `auth.users.phone` con `phone_confirmed_at`: tiene el índice único `users_phone_key` y va en E.164 **sin `+`** (`53XXXXXXXX`). Para "la cuenta de este número" usar `_user_id_by_verified_phone(text)`, que no es ejecutable por clientes porque es un oráculo número→cuenta.

**Esto depende de dos cosas:**
- **`phone_autoconfirm = false` en prod.** Se lee con `GET /auth/v1/settings` y la clave publicable (verificado el 2026-09-25 y de nuevo el 2026-09-27). Con autoconfirm, GoTrue confirmaría un `PUT /user {phone}` sin OTP. El `config.toml` local tiene `enable_confirmations = false`, pero es solo para desarrollo.
- **Un invariante de las escrituras con la API admin:** todo `phone_confirm` tiene que venir después de un OTP de ese número. Como `updateUserById` confirma antes de poner el número nuevo, una cuenta cuyo número actual nunca se confirmó quedaría con ese número dado por confirmado. Hoy ninguna cuenta con sesión tiene un número sin confirmar. Por lo mismo, `phone_confirmed_at` es por cuenta y no por número: si alguien cambia el teléfono desde el Dashboard sin `phone_confirm`, el número nuevo hereda la fecha de confirmación del anterior.

**Todo trigger en `auth.users` corre dentro de la transacción de GoTrue:** un error ahí rompe el login o la confirmación.
- **Errores contenidos:** el cuerpo va envuelto en `EXCEPTION WHEN OTHERS`, igual que el trigger de alta (la lección de 00595). Un vínculo que falla deja un WARNING y una fila en `rpc_attempt_log` (`outcome = 'link_failed'`); ahí es donde hay que buscar una invitación que quedó `approved` sin razón.
- **Sin esperas largas:** `SET lock_timeout TO '2s'` en la definición de la función convierte una espera de lock en un error que ese bloque atrapa. `WHEN OTHERS` no atrapa `query_canceled`, así que sin ese límite una espera terminaría cortada por `statement_timeout`, y ese error sí rompe el login.
- **Sin columnas en la definición:** el trigger no tiene lista de columnas ni `WHEN`, porque eso le impediría a GoTrue hacer `ALTER COLUMN TYPE` sobre esas columnas. La función filtra adentro y vuelve enseguida en cualquier otro UPDATE.
- **Cómo apagarlo:** `postgres` no es dueño de `auth.users`, así que no puede hacer `DROP` ni `DISABLE` de un trigger ahí. Para apagarlo, reemplazar el cuerpo de la función por `RETURN NEW`.
- **Cómo crearlo:** crear el trigger bloquea las escrituras a `auth.users` hasta el commit. Usar `SET lock_timeout` (con `RESET` al final) y dejarlo para el final de la migración.

Los números fuera de Cuba quedan en GoTrue sin `+` y `_normalize_cuban_phone` no los toca, así que las funciones les agregan el `+` antes de buscarlos.

**Orden de triggers:** los del mismo evento y momento disparan en orden de nombre (strcmp), así que el de aprobación corre después de `trg_fleet_members_protect` (`s` > `p`). Es defensa en profundidad, no algo de lo que dependa la corrección: el protect revierte todo lo que escribe el de aprobación, sin importar cuál corra primero.

**Trampa al ensayar:** `auto_link_fleet_member_on_signup` deja `app.trusted_fleet_update = '1'` hasta el final de su transacción. En prod no importa, porque esa transacción es la de GoTrue. Pero un ensayo que siembra usuarios y prueba al dueño en la misma transacción ve que el protect deja pasar todo, y el test del dueño falla por culpa del arnés. Hay que sembrar en una transacción aparte (`tcase` en `supabase/tests/00598/run.sh`).
