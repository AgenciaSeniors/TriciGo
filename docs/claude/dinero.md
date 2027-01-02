# Dinero: billeteras, cobros y recargas

> Parte de [`CLAUDE.md`](../../CLAUDE.md), que tiene las reglas de siempre y el índice. Una lección nueva de este tema va aquí, con su título en ese índice.

### NETOPIA webhook: el atomic claim debe permitir `failed → paid` (bug confirmado en prod 2026-05-23)

**Bug crítico documentado.** El intent `d3fc744f` (driver_quota $20 USD, 2026-05-23 03:26 UTC) reveló que NETOPIA puede enviar **DOS IPNs para la misma transacción**:

| Tiempo | IPN | Acción del webhook (PRE-fix) |
|---|---|---|
| 03:28:44 | `status=12, message="Invalid CVV"` (interim) | marca intent como `'failed'`, guarda error_message |
| 03:29:04 | `status=3, paid` (final) | **silenciosamente skipea** porque el filter del atomic claim no incluía `'failed'` |

Consecuencia: NETOPIA cobró real (email al cardholder lo confirmó), wallet TC nunca acreditada (0 filas en `ledger_transactions` para el intent).

**Fix shipped (PR #158, commit `42de9da`, EF v5)** — cambiar el filter del atomic claim en `supabase/functions/process-netopia-webhook/index.ts` rama `'paid'`:

```ts
// ANTES (buggy):
.in('status', ['pending', 'created'])

// DESPUÉS (correcto):
.in('status', ['pending', 'created', 'failed'])
+ clear error_message: null
+ ntpID discrepancy check (si difiere, return 500 para que NETOPIA reintente y un humano investigue)
```

**Patrón canónico para casos similares en otros providers (Stripe, Tropipay)**: cuando un webhook puede recibir IPNs intermedios + finales, el atomic claim del path "success" debe poder recuperar desde estados `'failed'` previos. Sino se bloquea silenciosamente el credit y la wallet no se acredita.

**Patrón canónico para reconciliación manual** cuando se descubre un caso histórico stuck (antes del fix): SQL en transacción:

```sql
BEGIN;
UPDATE payment_intents SET status='processing', error_message=NULL, updated_at=NOW()
  WHERE id='<intent>' AND status='failed';
SELECT process_recharge_payment('<intent>'::uuid, jsonb_build_object(
  'reconciliation', true,
  'reason', '...',
  'manual_credit_authorized_by', '<user>',
  'reconciliation_ts', NOW()::text
));
COMMIT;
```

El RPC es idempotente por `idempotency_key='stripe_recharge_<intent>'` — re-ejecución segura.

### NETOPIA: el país de la tarjeta lo dice quien paga (TG-491, 2026-12-25)

Hasta TG-491, las dos funciones que abren un pago le mandaban a NETOPIA «București, Romania» como dirección de todo el mundo, y un teléfono o un nombre inventados cuando la cuenta no tenía. Plan, con lo que hay que comprobar antes de desplegar: `docs/superpowers/plans/2026-12-25-tg491-netopia-billing-country.md`.

- **En `billing` va el dato real o vacío, nunca un relleno** (`_shared/netopia-billing.ts`). Sin país el pago no empieza (422 `billing_country_required`).
- **Con el teléfono o el correo vacíos, la página de NETOPIA se detiene a pedírselos a la persona** (sandbox, 2027-01-02). Por eso `/recargar` pregunta «Tu teléfono», con la regla de `typedPhone`, igual en la web y en la función. Acepta fijos: la de un contacto (`isValidContactPhone`) los deja fuera porque tiene que recibir un SMS. Va solo a NETOPIA y no queda en la fila, que puede leer quien recibe. **Lo que NETOPIA contesta se guarda solo con `keptAnswer`** (`_shared/netopia-billing.ts`): quita el teléfono y el correo de quien paga y después recorta. Al revés, el corte puede dejar un pedazo.
- **El país es el que la persona eligió en «País de la tarjeta».** Si no eligió, lo pone el servidor: el del teléfono **confirmado** de la cuenta, leído en ese momento. En `/recargar` se pregunta siempre, porque el único teléfono de la página es el de quien recibe.
- **La pantalla no decide el país, solo lo muestra.** Empieza en el del teléfono confirmado que dice la sesión de ese aparato, y esa sesión puede ser vieja: `verifyPhoneLink` cambia el teléfono en el servidor y no en la sesión guardada. Por eso manda `billing_country` solo cuando la persona lo eligió con la mano; si no, manda `billing_country_shown`, el que tenía a la vista. Si no es el del teléfono de ahora, el servidor no abre el pago (422 `billing_country_required`, con `country`), la pantalla muestra el que llegó y la persona vuelve a pagar. Leer la sesión otra vez antes de pagar no servía: podía traer el teléfono viejo, llegar después de una elección o no contestar.
- **Una pantalla nueva que cobre con tarjeta** usa `CardCountryField` (`@tricigo/ui/CardCountry`) o `CardCountrySelect` (web), con `useCardCountry(cuenta, authService.getConfirmedPhone, authService.onSessionChange, pagando)`. Al pagar pasa `...payment` a `createRechargeIntent` (con `payment` en `null` no hay país y se pide), y en el error, si `isBillingCountryNeeded(err)`, llama a `refused(err.country)` y muestra `wallet.card_country_changed` o `wallet.card_country_required` en el campo. Nunca se manda `country` como si la persona lo hubiera elegido. Mientras se abre el pago (`pagando`) el campo queda apagado (o la hoja se cierra) y el hook conserva el país que se mandó, aunque la sesión diga otro teléfono: lo toma al terminar; un campo apagado no toma el foco, así que se le da cuando se vuelve a encender.
- **Un código de teléfono que comparten varios territorios** (`countryOfPhone`): Jersey, Guernsey, Isla de Man, Mayotte y Bonaire salen de los números que siguen; el +590 no dice cuál es y se pregunta. Los móviles de Åland, Svalbard, el Vaticano, Sahara Occidental, Christmas, Cocos y Pitcairn son números comunes de Finlandia, Noruega, Italia, Marruecos, Australia y Nueva Zelanda, y cuentan como de ahí.
- **El país de un admin que recarga la cuenta de otra persona no queda en la fila** (`payment_intents.metadata`), que el titular puede leer: solo en el registro de la función.
- **La lista de países está dos veces:** `packages/utils/src/billingCountry.ts` y `supabase/functions/_shared/billing-country.ts`, iguales después de su primer comentario (`billing-country.test.ts`).
- **La regla de región (`cf-ipcountry`) no se cambia sin la decisión de Eduardo.** Supabase documenta esa cabecera para los registros de su gateway, no para una función: la línea `[netopia] payer` de los registros dice qué llega.

### NETOPIA: el `config.language` controla la UI hosted page, pero NO confirma controlar el email del cardholder

**Estado abierto 2026-05-23.** El spec de NETOPIA dice que `config.language` (ISO 639-1) controla "language you want **notifications** to be displayed in" — wording ambiguo. Empíricamente: la página hosted respeta el field (vimos pantalla en español), pero el **email de confirmación al cardholder llega en rumano** aunque mandamos `language: 'es'`.

No hay field documentado `customer.language` / `billing.language`. La única vía oficial es **ticket a soporte NETOPIA** preguntando: (a) si `config.language` afecta también el email, (b) si hay setting de dashboard para forzar idioma del email, (c) si se puede setear a nivel POS account.

Ticket abierto en el plan `~/.claude/plans/rol-eres-un-auditor-immutable-platypus.md` sección A.3 (texto en rumano + inglés, copy-paste-ready). Esperando respuesta de NETOPIA support (luni-vineri 9-18 hora Rumania).

Si NETOPIA confirma que `config.language` debe afectar el email también pero no lo hace → bug suyo, escalación. Si confirma que es feature gap, podemos agregar nota a CLAUDE.md y avisar a usuarios cubanos que el email llegará en rumano hasta nuevo aviso.

---

### Patrón "strict pricing parity via snapshot trigger" (PR #183 / 00299)

**Bug verificado 2026-05-23.** Cliente vio estimado de "Triciclo $3000" en search → completó viaje → solo se cobraron $1440. Perdió la confianza en el precio mostrado.

**Root cause:**

1. `accept_ride_v2` recalculaba `estimated_fare_cup` y lo **sobrescribía** anulando el experiment multiplier que el cliente había visto.
2. `complete_ride_and_pay` recalculaba el final con valores LIVE de `service_type_configs` + `surge` en lugar de leer del snapshot.
3. No había snapshot `estimate` persistido al crear el ride.

**Fix canónico (3 piezas coordinadas en una migración):**

```sql
-- A) Trigger AFTER INSERT ON rides que persiste el contrato del precio
CREATE OR REPLACE FUNCTION tg_rides_create_estimate_snapshot()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public, extensions, pg_catalog
AS $$
BEGIN
  -- Skip si ya existe (idempotency) o si estimated_fare_cup inválido
  IF NEW.estimated_fare_cup IS NULL OR EXISTS (
    SELECT 1 FROM ride_pricing_snapshots
    WHERE ride_id = NEW.id AND snapshot_type = 'estimate'
  ) THEN RETURN NEW; END IF;

  -- Lookup live rates + snapshotearlos
  INSERT INTO ride_pricing_snapshots (
    ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate,
    distance_m, duration_s, surge_multiplier, subtotal,
    commission_rate, commission_amount,
    total,           -- CONTRATO: total = NEW.estimated_fare_cup, lo que el cliente vio
    min_fare, corporate_commission_rate, default_commission_rate_snapshot
  ) VALUES (
    NEW.id, 'estimate', v_svc.base_fare_cup, v_eff_per_km, v_svc.per_minute_rate_cup,
    NEW.estimated_distance_m, NEW.estimated_duration_s, NEW.surge_multiplier,
    NEW.estimated_fare_cup,
    COALESCE(v_corp_commission_rate, v_commission_rate), v_commission_amount,
    NEW.estimated_fare_cup,  -- ← KEY: no recalcular, persistir el valor visto por el cliente
    v_svc.min_fare_cup, v_corp_commission_rate, v_commission_rate
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'snapshot insert failed for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;  -- ⚠️ Defensivo: snapshot fallido NUNCA debe bloquear ride creation
END;
$$;

-- B) accept_ride_v2: NO recalcular fare. Solo gates + UPDATE status='accepted'.
-- Eliminar todo el bloque de recálculo (v_raw_fare / v_base_fare / v_estimated_fare_cup).
-- El UPDATE NO toca estimated_fare_cup ni estimated_fare_trc.

-- C) complete_ride_and_pay: strict parity path
DECLARE v_strict_parity BOOLEAN := false;
BEGIN
  SELECT * INTO v_est FROM ride_pricing_snapshots
  WHERE ride_id = p_ride_id AND snapshot_type = 'estimate' LIMIT 1;
  v_strict_parity := (v_est.ride_id IS NOT NULL);

  IF v_strict_parity THEN
    v_fare := v_est.total;
    v_final_fare := GREATEST(v_fare - COALESCE(v_ride.discount_amount_cup, 0), 0)
                  + COALESCE(v_wait_charge, 0);
    -- Sin recálculo con km/min reales. El cliente vio v_est.total, le cobramos eso + wait.
  ELSE
    -- Legacy path: rides creados pre-trigger, recálculo con cap 1.3× + min_fare
    ...
  END IF;
END;
```

**Lecciones:**

- **El trigger debe ser defensivo** — `EXCEPTION WHEN OTHERS THEN RETURN NEW` para que un snapshot fallido NUNCA bloquee la creación del ride (el ride debe poder existir, el snapshot es bonus para parity).
- **complete_ride_and_pay debe tener fallback legacy** — porque los rides creados pre-trigger no tienen snapshot. Sin fallback, todos los rides viejos fallan al completar.
- **accept_ride_v2 NO toca estimated_fare_cup**. Esa columna es propiedad del trigger + createRide. accept_v2 solo gatekeepers + status update.
- **wait_charge se suma APARTE** del snapshot.total. El snapshot captura el precio prometido; wait_charge es un add-on que se acumula durante el viaje vía `calculate_wait_charge()`.

**Diagnostic SQL para confirmar paridad después del fix:**

```sql
-- Todos los rides completados POST-trigger deben tener estimate == final
SELECT r.id, r.created_at,
  r.estimated_fare_cup AS estimate,
  r.final_fare_cup AS final,
  (r.estimated_fare_cup - r.final_fare_cup) AS diff,
  EXISTS(SELECT 1 FROM ride_pricing_snapshots WHERE ride_id=r.id AND snapshot_type='estimate') AS has_estimate_snap
FROM rides r
WHERE r.status='completed' AND r.created_at > '2026-05-23 14:00:00'  -- post-trigger
ORDER BY r.completed_at DESC LIMIT 20;
-- Esperado: diff = 0 para todos. Si hay diff > 0 y has_estimate_snap=true, hay bug.
```

---

### Patrón "single-wallet consolidation con alias legacy" (PR #184 / 00300)

**Bug verificado 2026-05-23.** Driver Eduardo Admin tenía 3 wallets desacoplados:

- `tricicoin` = 920 TC (gate `accept_ride_v2` chequea aquí + comisión se debita aquí)
- `driver_quota` = 22,260 TC (recharges NETOPIA acreditadas aquí — pero NUNCA usadas)
- `driver_cash` = −60,513 TC (deuda histórica BUG-211, dead)

Cuando el driver recargaba $20 USD vía NETOPIA, el saldo iba a `driver_quota` (visible al user en Wallet) pero el gate de aceptar rides chequeaba `tricicoin` (invisible). Sin esta consolidación, se agotarían las 920 TC de seed y el driver no podría aceptar más viajes aunque tuviera 22k en otra wallet.

**Patrón canónico para consolidar 2 account_types en 1 (single-wallet model):**

```sql
-- 1) Aceptar el nombre nuevo en el CHECK constraint, MANTENIENDO el legacy como alias
ALTER TABLE payment_intents
  DROP CONSTRAINT IF EXISTS payment_intents_recharge_type_chk;
ALTER TABLE payment_intents
  ADD CONSTRAINT payment_intents_recharge_type_chk
  CHECK (recharge_type IN ('customer', 'driver_quota', 'tricicoin'));
-- ⚠️ NO eliminar 'driver_quota' del enum — clients pre-migración siguen mandándolo

-- 2) RPC routing: ambos legacy + nuevo apuntan al mismo destino
CREATE OR REPLACE FUNCTION process_recharge_payment(...)
BEGIN
  IF v_intent.corporate_account_id IS NOT NULL THEN
    v_account_type := 'corporate_cash';
  ELSIF v_intent.recharge_type IN ('tricicoin', 'driver_quota') THEN
    -- ⭐ Alias legacy: ambos rutean a tricicoin (single-wallet driver)
    v_account_type := 'tricicoin';
  ELSE
    v_account_type := 'customer_cash';
  END IF;
  ...
END;

-- 3) One-time backfill DO block con idempotency key per-user
DO $$
DECLARE rec RECORD; v_tricicoin_account_id UUID; v_idem_key TEXT;
BEGIN
  FOR rec IN SELECT * FROM wallet_accounts WHERE account_type='driver_quota' AND balance>0
  LOOP
    v_idem_key := '00300_backfill_dq_to_tc:' || rec.user_id::TEXT;
    -- ⭐ Skip si ya aplicado (idempotency) — permite re-correr la migración sin doblar
    IF EXISTS (SELECT 1 FROM ledger_transactions WHERE idempotency_key = v_idem_key) THEN
      CONTINUE;
    END IF;
    -- 2 ledger entries (debit driver_quota / credit tricicoin) con type='adjustment'
    INSERT INTO ledger_transactions (...) VALUES (..., v_idem_key, 'adjustment', 'posted', ...);
    INSERT INTO ledger_entries (...) VALUES (..., -rec.dq_balance, 0);
    INSERT INTO ledger_entries (...) VALUES (..., +rec.dq_balance, v_tc_balance + rec.dq_balance);
    UPDATE wallet_accounts SET balance = 0 WHERE id = rec.dq_account_id;
    UPDATE wallet_accounts SET balance = v_tc_balance + rec.dq_balance WHERE id = v_tricicoin_account_id;
  END LOOP;
END $$;

-- 4) Deprecation markers (NO drop todavía — esperar 2-3 meses para asegurar zero callers)
COMMENT ON FUNCTION recharge_driver_quota IS '00300 DEPRECATED: usar process_recharge_payment con recharge_type=tricicoin.';
```

**Lecciones:**

- **Backward compat con alias legacy es crítico** — clients viejos siguen funcionando hasta que se actualicen.
- **Idempotency key per-user** en el backfill evita doblar saldos si re-corres la migración.
- **NO dropear funciones deprecated en la misma migración** — `COMMENT ... DEPRECATED` y dropear en Fase 2 una vez confirmado zero callers vía SQL audit.
- **El frontend debe actualizarse en mismo PR** para mandar el nombre nuevo (`'tricicoin'` en lugar de `'driver_quota'`), pero el alias legacy lo cubre si algún build viejo sigue corriendo.

---

### Wallet model — 2 generaciones coexistiendo (verificado 2026-05-28)

**Esto es crítico para cualquier RPC nuevo o fix que toque dinero.** Hay 2 generaciones de wallets viviendo en `wallet_accounts` simultáneamente:

**Gen A (pre PR #184)** — código viejo aún los toca:
- Driver: `driver_cash` (earnings) + `driver_quota` (commission credit, deprecated)
- Customer: `customer_cash`

**Gen B (post PR #184)** — wallet "vivo" actual:
- Driver: `tricicoin` (consolidado, todo aquí)
- Customer: `customer_cash` (sin cambio — funciona como saldo TC)

**Drift histórico real verificado en prod**:
| account_type | balance total | users | notas |
|---|---|---|---|
| `tricicoin` | 196,814 | 7 drivers | Gen B activo |
| `driver_cash` | 228,696 | 3 | Gen A legacy, sigue creciendo si no se hace el fix |
| `customer_cash` | 23,600 | 3 | activo |
| `corporate_cash` | 5,000 | 1 | activo |
| `platform_revenue` | 82,044 | 1 | activo |

Ejemplo concreto: Eduardo Admin tiene `tricicoin=80,905` (visible) Y `driver_cash=−60,403` (legacy drift BUG-211).

**Patrón canónico cuando vas a tocar wallets en un RPC nuevo**:

1. **Drivers**: usar `tricicoin` para earnings y commission. NUNCA `driver_cash` (excepto insurance que sigue ahí por legacy — referencia el código del ELSE branch en `complete_ride_and_pay`).
2. **Customers**: usar `customer_cash` para saldo TC.
3. **Corporate**: `corporate_cash` para wallet de empresa (necesita `admin_adjust_wallet` extended desde 00338 para acreditar via RPC oficial). **Se asocia al CREADOR de la cuenta (`corporate_accounts.created_by`), nunca al id de la cuenta**: así la buscan `handle_corporate_ride_completion` (el cobro real; la rama corporativa de `complete_ride_and_pay` es un `NULL`), `process_recharge_payment`/`_refund` y `admin_adjust_wallet`. El id de la cuenta no es un `users.id`: choca con la FK y con la verja de 00591 (42501). El cliente usaba la clave vieja de la 00086 y falló en silencio hasta 00601 (`register_corporate_account`, que crea cuenta, fila de admin y billetera en una transacción). Los lectores `getCorporateBalance` (corporate y wallet service) usaban la clave vieja y mostraban 0 hasta 00624: ahora leen con `get_corporate_balance(p_account_id)`, que sigue `created_by` y deja leer a cualquier admin de la empresa (un segundo admin no puede leer la billetera del creador directo: `wallet_accounts` es propia o de admin). Por lo mismo, los nombres y teléfonos de los empleados salen de `get_corporate_employees` (`users` es propia o de admin), y `addEmployee` busca con `find_user_by_phone` (teléfono confirmado), nunca leyendo `users.phone`. Consecuencia del diseño: un creador con dos cuentas corporativas comparte UNA billetera.
   - **Desde 00625 los viajes corporativos son prepagos.** `tg_rides_validate_corporate` acepta un viaje pagado por la empresa solo si esa billetera cubre su estimado: saldo − `held_balance` − los estimados de los otros viajes en curso de **todas** las empresas del mismo creador. Bloquea la fila de la billetera (`FOR UPDATE`) antes de sumar, así dos pedidos simultáneos no gastan la misma plata. Corre al crear el viaje, al pasarlo a la empresa y cuando sube el estimado, solo con el viaje en curso: un cambio de estado no dispara el trigger, así que nunca frena un viaje empezado (salvo el recálculo por una parada de alguien que dejó de ser empleado; ver § "Empleados de una empresa"). El cobro al completar puede pasar del estimado (espera), y la billetera puede quedar algo negativa. Un viaje programado retiene su estimado desde que se pide. El presupuesto mensual también cuenta los viajes en curso de la empresa.
   - **La empresa fija su presupuesto mensual y su tope por viaje** (0 = sin límite; los dos `>= 0`). Hasta 00625, `tg_corporate_accounts_protect_admin_fields` los revertía en silencio a todo JWT que no fuera admin de plataforma, y la pantalla decía "Guardado". `updateAccount` relee la fila: si no cambió, lanza `CORPORATE_LIMITS_NOT_SAVED` o `CORPORATE_NOT_ADMIN`.
   - **Los tipos de viaje que paga la empresa (`allowed_service_types`) los revisa también el servidor desde 00722.** Un envío cuenta como `mensajeria`, en cualquier vehículo (se guarda con el slug del vehículo); un viaje de pasajero, por su `service_type`; una lista vacía paga todo. La opción vieja `triciclo_cargo`, que los formularios ofrecen hasta la 1.8.1, cuenta como `mensajeria`: ese servicio no se puede pedir, y una empresa que marcara solo esa opción veía rechazados todos sus viajes. Las opciones del formulario son `CORPORATE_RIDE_KINDS`. Hasta 00722 solo lo miraban las apps, comparando el slug: una empresa que permitía solo "Mensajería" rechazaba sus propios envíos y una que permitía "Moto" pagaba envíos en moto. `tg_rides_validate_corporate` lo revisa solo cuando la empresa empieza a pagar el viaje (alta o cambio de empresa o de método), nunca en un cambio de tarifa, así que editar la lista no frena un viaje en curso. La regla compartida es `corporateAllowsRide` (`@tricigo/utils`); el rechazo trae DETAIL `corporate_service_type_not_allowed`. Ensayo: `supabase/tests/00722/run.sh`.
   - **`current_month_spent` lo recalcula el cron `refresh-corporate-month-spend` (minuto 2 de cada hora)** con los `corporate_rides` del mes en La Habana. Antes solo sumaba: el cron que lo reiniciaba (00027) ya no existe. El trigger usa la suma real; esta columna la leen las pantallas y el chequeo previo del cliente.
   - **La empresa no opina sobre una tarifa que no sube (00851).** Un UPDATE de `rides` llama a `tg_rides_validate_corporate` solo si cambia la empresa o el método de pago, o si sube la tarifa; un INSERT, siempre. Antes corría con toda escritura del estimado: quitar una parada con el empleado dado de baja, la empresa suspendida o el tope bajado se rechazaba en silencio, y la parada se iba pero su recargo quedaba. La condición está en el `WHEN` de `trg_rides_validate_corporate_change`, no en la función, que conserva su cuerpo porque 00840, 00847 y 00848 lo parchean con verja md5. La 00834 va antes: sin ella, quien ya no tiene empresa que le pague podría quitar una parada y volver a agregarla sin recargo, así que la 00851 se niega a correr y no cambia nada. Una regla nueva para otro tipo de UPDATE tiene que ampliar también ese `WHEN`, y volver a crear `trg_rides_validate_corporate` con UPDATE trae el error de vuelta. Ensayo: `supabase/tests/00851/run.sh`. **Estado:** aplicada en prod el 2026-12-26 (`20261226050657`).
   - Los rechazos del trigger tienen `MESSAGE` en español y `DETAIL` con un código `corporate_*`. `createRide` los convierte en `AppError` con ese mensaje; los motivos del chequeo previo del cliente (`ACCOUNT_NOT_APPROVED`…) se traducen en `_corporate-rides.ts`. Ensayo: `supabase/tests/00625/run.sh`.
4. **Platform**: `platform_revenue` para commissions/insurance.

**Si encontrás un RPC que credita `driver_cash` para earnings**: es bug silencioso. Verificar con SQL `SELECT prosrc FROM pg_proc WHERE proname='X'` y buscar `'driver_cash'`. Fix patrón: change `ensure_wallet_account(_, 'driver_cash')` → `'tricicoin'` para el path del driver.

Migration de referencia: `00340_complete_ride_and_pay_tricicoin_mixed_fix.sql` cerró este bug para los payment methods `tricicoin` y `mixed`.

**La deuda de una billetera va en `debt_cup` (00860, TG-498, 2026-12-25).** Solo las billeteras de conductores (`tricicoin`) y empresas (`corporate_cash`) pueden quedar en negativo: una recarga que el banco devuelve después de gastada, un viaje de empresa por encima del saldo, un ajuste. El respaldo (`anchor_usd_cents` y `unbacked_cup`) no puede ser negativo, así que hasta la 00860 `revalue_anchored_wallets()` ponía esa billetera en 0 de noche y la plataforma pagaba la deuda. Una recarga hecha antes de esa noche también la borraba, y con dinero de un bono la noche devolvía entera la recarga devuelta. No le había pasado a nadie: al 2026-12-25 ninguna billetera de conductor ni de empresa estuvo nunca en negativo (las que lo están son las dos de la plataforma, `platform_promotions` y `platform_fx_reserve`).
- **El saldo es dólares a la tasa del día + `unbacked_cup` − `debt_cup`.** La deuda queda fija en CUP. Quien gasta el saldo que ve no debe nada por lo que el dólar haya bajado ese día; eso se perdona hasta lo que pagó ese saldo. Ningún gasto rebaja lo que ya se debe.
- **Una recarga devuelta se lleva los dólares que trajo.** Los que ya no están en la billetera se deben en pesos, a la tasa de ese día, hayan pagado un viaje o una deuda: pagar una deuda es gastar (V6, V7, G32, G36, G38, G40). Por eso nadie debe y tiene dólares a la vez, que es lo que hacía que el dólar moviera lo que se debía; `money-health-check.sql` avisa si una billetera tiene las dos cosas. **No intentar recordar qué recarga pagó qué deuda:** la billetera junta los dólares de todas, y cada forma de repartirlos se equivocaba según el orden en que entraban o se gastaban.
- **Todo lo que entra paga primero la deuda;** solo el resto queda respaldado. Paga con los pesos de una promoción y después con los dólares. Vale también para un bono, un regalo y lo que gana un conductor en un viaje.
- **Un saldo en negativo no es siempre una deuda:** entre dos noches el saldo muestra la tasa de la última, y la noche lo corrige. Para saber qué debe una billetera se lee `debt_cup`, no el signo del saldo.
- **La devolución de una recarga saca los dólares que esa recarga puso, no los de la tarjeta.** Primero pone la billetera al día con la tasa del momento, igual que la noche y contra `platform_fx_reserve`, y después saca los dólares a esa tasa: lo que queda es lo que la respalda. Bloquea la reserva antes que la billetera, como la noche; al revés, las dos se traban.
- **Sin una tasa fresca (`get_fresh_exchange_rate()` vacía) nadie revalúa: ni la noche ni una devolución.** Los dólares que salen se llevan su parte de lo que muestra el saldo, y el resto espera a la noche siguiente. Lo que se debe no espera: los dólares que quedan pagan la deuda que vuelve a la tasa que usan los movimientos, sea de hoy o no (si no, se perdían; pruebas Y1 a Y6). Lo gastado se cuenta con la tasa que usan los movimientos de ese día (`get_current_exchange_rate()`).
- **Para poner una billetera al día se usa `_revalue_wallet`** (la noche, la devolución y la reversión de un regalo): escribe el movimiento contra `platform_fx_reserve`. Un peso de redondeo se deja, salvo que sea el que hace que deba o no deba.
- **En un pasajero, lo que una recarga cubrió de una anterior (`recovers_cup`) vuelve en los mismos pesos si la devuelven:** son los que la app le dijo antes de pagar.
- **Un regalo no pasa de lo que la billetera vale en ese momento** (dólares a la tasa de ahora + `unbacked_cup`), aunque el saldo muestre más porque el dólar bajó después de la última noche. `send_gift` lo rechaza con `Tu saldo vale hoy N TriciCoin…` y DETAIL `Insufficient balance`, que es lo que la web traduce. Mueve los mismos dólares de una billetera a la otra, con sus decimales, así que lo que llega vale siempre lo que dice: también cuando paga una deuda. Antes, regalar todo ese día creaba dinero en la otra billetera, y a quien debía le dejaba saldo a favor hasta la noche. **Una función nueva que mueva saldo entre dos billeteras comprueba lo mismo antes de mover, no lo arregla después.**
- **Revertir un regalo devuelve los mismos dólares y los mismos pesos que movió** (sus `anchor_directives`), a la tasa de ahora y con las dos billeteras puestas al día antes. Si la otra persona ya gastó de uno, sale del otro.
  - **Con una deuda de por medio no se revierte:** si el regalo pagó una deuda (`gift_debt_payments`, una tabla-candado que escribe `send_gift`: quien manda el regalo lee sus metadatos y no puede enterarse de lo que debía la otra persona; DETAIL `gift_paid_debt`) o si una de las dos billeteras debe algo (`gift_wallet_owes`: `debt_cup`, o una recarga devuelta sin cubrir). El panel lo dice y se ajustan las dos a mano. **No intentar calcularlo:** una deuda está en pesos desde su día y lo que la pagó valía otra cosa; tres vueltas de Codex seguidas encontraron otro caso distinto en cada intento. Nunca se revirtió ninguno.
  - Las dos billeteras salen de los movimientos del regalo, no del rol que cada persona tiene hoy: un conductor puede regalar desde la de pasajero.
  - Sin una tasa fresca no revierte (`no_exchange_rate`). Bloquea la fila del regalo: dos admins a la vez lo revierten una sola vez.
- **El trigger no se fía de `balance_after`:** `complete_ride_and_pay` lee el saldo del conductor sin bloquearlo, y otro movimiento puede entrar en el medio. Calcula el saldo que queda con la fila bloqueada y los movimientos de esa transacción. **Una función que le saca saldo a un conductor o a una empresa escribe primero el movimiento y después la billetera;** la única al revés es `admin_adjust_wallet`, y el trigger la reconoce por `reference_type = 'admin_action'`.
- **La tasa se lee con las billeteras ya bloqueadas, y una sola vez por operación.** Leída antes, una devolución, la reversión de un regalo o la noche que esperaban a otra sesión seguían con la tasa vieja, y dejaban una deuda de más o de menos (V20 a V28). La noche la lee de nuevo con cada billetera bloqueada. El trigger guarda la que leyó para cada billetera hasta que termina la transacción (`app.wallet_rates`): un viaje mixto escribe lo que gana el conductor y la comisión uno detrás del otro, y si el dólar cambiaba en medio aparecían dólares o bajaba una deuda (G37). Orden: `platform_fx_reserve` si la operación revalúa, después las billeteras y recién entonces la tasa. `send_gift` y `admin_reverse_gift` la escriben en su movimiento (`usd_cup_rate`) y el trigger usa esa: con otra, la caída del dólar en medio del regalo se perdonaba o se cobraba (G27b). **Un movimiento nuevo que saque dólares calculados con una tasa manda también esa tasa.**
- **Lo que respalda una billetera se calcula en `numeric`** (dólares por la tasa, y después `unbacked_cup` y `debt_cup`), y recién el saldo se guarda como entero, porque la cuenta puede pasar de 2.147.483.647. Una billetera cuyo saldo pasara de ahí queda como está y deja una fila `out_of_range` en `rpc_attempt_log`; antes, un error en una deshacía la noche de todas (M1 a M4). `_revalue_wallet` responde NULL cuando no pudo ponerla al día y 0 cuando ya lo estaba: una devolución hace entonces lo mismo que sin tasa fresca, y un regalo no se revierte (M6 a M8).
- **Una función que mueve saldo entre dos billeteras las toma con `_lock_two_wallets(a, b)`**, que nunca se queda con una mientras espera la otra. La propina y el cobro del viaje empiezan por el pasajero, y la noche por el `id` más bajo: con cualquier orden fijo, un regalo y una de ellas se trababan entre sí y PostgreSQL deshacía una de las dos (V25, los ocho cruces).
- **Un bono que se retira por encima de lo que queda de él se perdona**, como decidió la 00446: no deja deuda.
- **La billetera del pasajero nunca debe acá:** su CHECK la frena en 0, y lo que falta de una devolución queda en `payment_intents` (00639).
- **Una migración que redefina `tg_ledger_maintain_usd_anchor`, `revalue_anchored_wallets`, `send_gift` o `admin_reverse_gift`** parte de los cuerpos de la 00860. También `process_recharge_payment` y `process_recharge_refund`. Un movimiento nuevo que mande `anchor_directives` no calcula la deuda: la calcula el trigger. Con la tasa quieta, la noche no tiene que mover ninguna billetera: es la prueba X1 de `supabase/tests/00860/debt/tests.sql`.
- **Al aplicarla, la frena una billetera de conductor o empresa que haya estado alguna vez en negativo, con una recarga devuelta o con movimientos que no se siguen uno al otro** (el 2026-12-26 solo la del conductor de las capturas de la tienda, que ya está mirada y anotada en `c_settled` hasta ese movimiento, con la huella de su historia: solo pasa con esos movimientos y ese saldo, y lo que venga después se revisa como en cualquier otra): nada en ella dice cuánto es deuda, cuánto es solo el dólar y cuánto ya pagó otra recarga o la noche. Si aparece otra antes de aplicarla, se miran sus movimientos, se decide qué debe y se escribe en la migración.
- **Un pago, una devolución, un regalo o la noche que empezó antes de que la 00860 termine de aplicarse falla y se repite.** Esperan a la migración con la función vieja en la mano; `trg_ledger_says_its_rate` rechaza un movimiento de esas claves que no diga la tasa que usó (DETAIL `began_before_00860`). NETOPIA vuelve a mandar el aviso, la persona vuelve a tocar, y la noche se repite al día siguiente o a mano con `SELECT revalue_anchored_wallets()` (C5, L9 y L11).
- **También la frena toda recarga completada antes que no esté escrita en la migración con sus dólares, o que no apunte a su propio crédito (H8):** nada dice qué tasa leyó. Las horas de `exchange_rates` son las del comienzo de cada cambio, no las de cuándo se pudo ver, y un cambio puede quedar abierto más de un minuto. Las 5 que había el 2026-12-26 están miradas una por una. Si aparece otra antes de aplicarla, se mira y se suma a la lista.
- **Es todo o nada:** el primer bloque compara cada pieza que la 00860 crea (columnas, restricciones, tabla, funciones por md5 y trigger) con `c_whole`, y se detiene si falta una o si es otra con el mismo nombre (H8). Quien cambie el cuerpo de una de sus funciones actualiza ahí su md5: la segunda pasada del ensayo falla si no.
- **Estado:** sin aplicar en prod.

**`held_balance` está FUERA del modelo de ancla USD (deuda dormida, verificado 2026-06-27).** El ancla (revaluación + trigger) solo razona sobre `wallet_accounts.balance`; `held_balance` (fondos congelados en holds) no participa. Hoy es inofensivo porque los holds están dormidos (`held_balance=0` siempre; `complete_ride_and_pay` debita `balance` directo, no usa holds). **Si alguna vez se reactivan los holds** (mover N CUP de `balance`→`held` al iniciar un viaje), el ancla quedará reflejando solo `balance` y se desincronizará de `balance+held` → al liberar/capturar el hold la revaluación puede regalar o destruir valor. Antes de reactivar holds hay que extender el modelo de ancla para que cubra `balance + held_balance` (o snapshotear el ancla del monto congelado). Auditoría FX: `~/.claude/plans/tengo-una-pregunta-porque-composed-hare.md`.

### Feature "Regalo" (gift P2P closed-loop) — estado canónico (cerrado 2026-05-29)

**Qué es.** Un usuario envía saldo TriciCoin a un amigo dentro de la app, posicionado como **"Regalo"** (no "transferencia de dinero"). Disponible en cliente, conductor y admin. Esto **revierte deliberadamente** la decisión de `00274_remove_p2p_transfer.sql` (que eliminó el P2P libre por riesgo e-money), reposicionándolo como **closed-loop**: el destinatario debe ser un usuario TriciGo activo, el saldo regalado solo se gasta en viajes (no cash-out), y el admin puede revertir/congelar.

**Mecánica.** El regalo es una **transferencia atómica de doble entrada** (misma plantilla que el `transfer_wallet_p2p` removido). Wallet origen/destino **según rol**: pasajero → `customer_cash`, conductor → `tricicoin` (cross-type permitido por el ledger). Resuelto server-side por el helper `_gift_wallet_type(user_id)`.

**Migraciones `00343`–`00346` (aplicadas a prod + verificadas).** RPCs vivos:
| RPC | Qué hace | Gate |
|---|---|---|
| `send_gift(from, to, amount, note)` | débito wallet-rol emisor + crédito wallet-rol receptor; `wallet_transfers.kind='gift'` | `is_admin() OR auth.uid()=from`; valida `amount>0`, no-self, receptor `is_active`, saldo, no-frozen |
| `find_user_by_phone(phone)` | restaurado verbatim de `00216` | auth + `check_rate_limit(...,30,3600)` + match exacto + revoke anon (anti-enumeración BUG-195) |
| `find_user_by_gift_code(code)` | resuelve `referral_codes.code → user` | auth + mismo rate-limit |
| `admin_send_gift(...)` | regalo manual desde `platform_promotions` | doble gate admin (`auth.uid()=admin_id` + rol) + `admin_actions` audit |
| `admin_reverse_gift(transfer_id, admin_id)` | **asiento de compensación** (receptor→emisor), marca `reversed_at/reversed_by` | gate admin; ledger inmutable (nunca UPDATE) |
| `get_gift_stats()` | KPIs globales (total, reversed, volumen, 7d, distinct senders) | `is_admin()` |
| `freeze_wallet` / `unfreeze_wallet` | congelar/descongelar wallet de abusador | reusados de `00013`; `send_gift` falla con "wallet frozen" |

**La clave de reintento de un regalo es de quien lo envía (00828).** `send_gift` la guarda y la busca como `gift:<emisor>:<clave>`; sin clave guarda `gift:<uuid>`. Un regalo anterior a la 00828 tiene la clave sola, y un reintento de ese mismo emisor lo encuentra igual. `recharge_driver_quota` sigue la misma regla (`quota_recharge:<conductor>:<clave>`). Las apps mandan lo mismo de siempre. Cuerpos tras 00828 (md5; una migración que los redefina parte de estos y conserva sus líneas `-- 00828`): `send_gift` `48ee28b2…`, `recharge_driver_quota` `266777d7…`. **Un texto que manda un cliente nunca va solo a `ledger_transactions.idempotency_key`:** lleva delante el nombre de la operación y la cuenta. Esa columna es única y las demás funciones usan claves que se pueden adivinar. Si la suya ya existe, unas no hacen nada (`recharge_refund_<intent>`, `fx_reval:<billetera>:<día>`) y otras fallan (`ride_payment:<viaje>`, el cobro del viaje). Ensayo: `supabase/tests/00828/run.sh`. **Estado:** aplicada en prod el 2026-12-24 (`20261224181859`), con los dos md5 de arriba.

**QR (Fase 2).** Generar: `react-native-qrcode-svg` (JS puro sobre `react-native-svg` ya presente → **NO requiere rebuild**), render con guard `Platform.OS !== 'web'`. Escanear: `expo-camera` (`CameraView` + `barcodeScannerSettings={{barcodeTypes:['qr']}}`) en `apps/<app>/src/components/GiftQrScanner.tsx` (**NO** en `packages/ui`, para no meter `expo-camera` como dep del paquete compartido) → **requiere rebuild APK**. Deep link `tricigo://gift/<code>` (driver: `tricigo-driver://`): `apps/<app>/app/gift/[code].tsx` **resuelve** el código → usuario y abre la pantalla de regalo pre-cargada (NO "redime" como referido — el código identifica al **destinatario**).

**Escanear en la web (TG-18, punto 5).** "Escanear QR" de `/wallet/gift` abre `/wallet/gift/scan`, que lee el QR con la cámara y vuelve a `/wallet/gift?code=<código>`; el destinatario desconocido y el código propio los contesta la página de regalo, como en la app.
- **La cámara se permite solo en esa ruta:** el sitio manda `Permissions-Policy: camera=()` y una regla de `next.config.ts` puesta después de `'/(.*)'` la reemplaza por `camera=(self)` solo en `/wallet/gift/scan` (`src/__tests__/giftQrScanner.test.ts`).
- **La política es del documento, no de la URL.** Una navegación del lado del cliente (`next/link`, `router.push`) conserva la política del documento donde empezó, así que la cámara seguiría bloqueada. Por eso se entra y se sale del escáner con carga completa: `<a>` simple y `hardNavigate` (`window.location.replace`). Después del login tampoco se vuelve directo al escáner: el login sigue con `router.push`.
- **El lector:** el `BarcodeDetector` del navegador donde existe (Chrome de Android y de macOS); en Safari de iPhone y Chrome de Windows, el ponyfill `barcode-detector` (ZXing en WebAssembly), cargado aparte y solo en esos navegadores. Su `.wasm` se sirve desde el sitio (`/_next/static/media/`) y no desde jsDelivr, que el CSP no permite. Las dos dependencias van fijadas, y una prueba compara el SHA-256 del `.wasm` con el que espera el ponyfill: al subir una, subir las dos.
- **El `<video>` queda montado en todos los estados**, también en los de error, que se muestran encima. Antes se desmontaba al fallar, y "Intentar de nuevo" pedía la cámara antes de que React lo volviera a poner: una cámara que respondía enseguida no encontraba el video, se cerraba y la página quedaba en "Abriendo la cámara…" (revisión cruzada, ronda 1). La prueba que lo cubre toca el botón sin `act()`, porque `act()` dibuja primero y esconde la carrera.
- QR aceptados (`apps/web/src/lib/giftQr.ts`): `tricigo://gift/<código>`, `tricigo-driver://gift/<código>`, `https://tricigo.com/gift/<código>` y el código solo. Cualquier otro QR se avisa y la cámara sigue leyendo.

**Service layer.** `walletService.sendGift/findUserByPhone/findUserByGiftCode/getGifts`; `adminService.getGiftStats/freezeWallet/unfreezeWallet` (toman el admin via `getUser()` internamente). Schemas `sendGiftSchema` + `giftCodeSchema` (`/^[A-Za-z0-9]{6,16}$/`) reemplazaron al huérfano `transferP2PSchema`. PRs Fase 1: #279/#280/#281/#282; Fase 2 extendió esos mismos PRs + #287 (admin) + #288 (plugin fix).

---

### Feature "Compartir viaje" (shared ride) — estado canónico (cerrado 2026-05-29)

**Qué es.** Para viajes en **triciclo** (`triciclo_basico`, único triciclo de pasajeros), el pasajero activa "Compartir viaje": acepta que el conductor recoja otros pasajeros (efectivo, **fuera de la app**) en los asientos libres. Por cada asiento libre que ofrece, el pasajero recibe un **descuento por adelantado** (7% por asiento, configurable). El conductor lo ve **solo informativo** (badge "Comparte · N asientos") y cobra sobre la tarifa con descuento; su incentivo es el efectivo extra.

**El punto clave de seguridad.** `rides.discount_amount_cup` **NO se confía del cliente** — el trigger `tg_rides_validate_promo_discount` (BUG-115, `00172`, endurecido en `00320/00322`) lo recomputa server-side en cada INSERT/UPDATE. Por eso el descuento por compartir **no se puede sumar desde el cliente**. **Solución: extender ese mismo trigger** (`00347`) para que sume promo + compartir en `discount_amount_cup`. Así `complete_ride_and_pay` y el estimate snapshot **NO cambian** (su `final = snapshot.total − discount_amount_cup + wait` ya resta el total).

**Migración `00347` (aplicada a prod + verificada).**
1. `UPDATE service_type_configs SET max_passengers = 4 WHERE slug='triciclo_basico'` (estaba en 8).
2. `INSERT platform_config ('shared_ride_discount_per_seat_pct','7') ON CONFLICT DO NOTHING`.
3. Columnas en `rides`: `shared_ride BOOL`, `shared_ride_seats_occupied INT`, `shared_ride_discount_cup INT` (audit/display).
4. `CREATE OR REPLACE tg_rides_validate_promo_discount()` con un bloque shared-ride al inicio (clamp `seats_occupied` a `[1, cap−1]`, `free = cap−occ`, `v_shared = FLOOR(estimated_fare × free × pct/100)`) y **cada** asignación de `discount_amount_cup` arrastra `v_shared` (aplica con o sin promo). Final: `LEAST(promo + shared, estimated_fare)`. Trigger recreado con `UPDATE OF ..., shared_ride, shared_ride_seats_occupied`.

**Verificado en prod** (transacción rolleada): triciclo fare 2200, 1 asiento ocupado → 3 libres → `shared_ride_discount_cup = FLOOR(2200×3×7/100) = 462` ✓. **Anti-tamper**: cliente manda `discount_amount_cup=9999` en ride no-compartido → recomputado a **0** ✓.

**Frontend.** Cliente: `ride.store.ts` (`shareRide` + `setShareRide`, reusa `passengerCount` como asientos ocupados); toggle "Compartir viaje" en `app/(tabs)/index.tsx` (solo `serviceType==='triciclo_basico'` y tarifa>0) con preview en vivo; `useRide.ts` pasa `share_ride`+`declared_passengers` (solo triciclo). Conductor: badge en `IncomingRideCard.tsx`. Admin: `shared_ride_discount_per_seat_pct` en `KNOWN_KEYS` (super_admin edita). PRs #289 (backend) / #290 (driver) / #291 (cliente) / #292 (admin).

---

### Un viaje que no se cobró nunca aparece como cobrado: `rideCharge` (TG-123, 2026-12-10)

`riderChargedTotal` cae al estimado cuando no hay tarifa final, así que un viaje cancelado sin conductor decía «Total cobrado 6,384 CUP», con comisión y parte del conductor. Qué se puede llamar «cobrado» lo decide una sola función, `rideCharge(ride)` (`packages/utils/src/farePresentation.ts`), por el **estado** del viaje: `charged`, `estimated`, `not_charged` o `cancellation_fee` (la tarifa que existió hasta la 00373).

- **Una pantalla nueva que muestre el precio de un viaje usa `rideCharge`**, nunca `final_fare_cup ?? estimated_fare_cup`. Un cancelado dice «No se cobró nada», sin desglose.
- **`final_fare_cup` ya tiene el descuento restado** por `complete_ride_and_pay`: no se resta otra vez. El estimado es bruto, y ahí sí se resta.
- Un viaje en disputa con tarifa final cuenta como cobrado: se completó antes de la disputa.
- La comisión se muestra solo si el snapshot es `final`: la del `estimate` nunca se cobró.
- `getReceiptData` rechaza con `RIDE_NOT_CHARGED` un viaje sin cobrar, y el CSV del historial exporta 0 en un cancelado.
- La lista y el detalle de la app del pasajero todavía usan `riderChargedTotal`.

### De qué está hecho un precio: un solo desglose y las mismas palabras (TG-36, 2026-12-23)

Cada lugar armaba su propio desglose y varios no sumaban (el PDF contaba el mal tiempo dos veces, el correo mostraba la tarifa genérica del servicio). Ahora todos usan `packages/utils/src/farePresentation.ts`, que **no calcula ningún precio**: reparte lo que el servidor guardó.

- **Un viaje:** `rideFareBreakdown(ride, record)`, con `useRideFareRecord(ride)` para las paradas, la zona, la franja y la empresa. Mientras no se pueda leer, las líneas de la fila igual suman. **Una cotización:** `quoteFareBreakdown(estimate, descuentos)`. Las dos se dibujan con `FareLines` (uno en la app, otro en la web).
- **Las palabras** son `common:fare_detail`. El PDF y el correo no cargan i18n y usan `FARE_WORDS`; `fareWords.test.ts` las compara. Las del conductor son `DRIVER_FARE_WORDS` y `driver.json trip.*`.
- **El correo** usa `supabase/functions/_shared/fare-breakdown.ts`, copia textual del tramo marcado en `farePresentation.ts`. Una prueba compara los dos textos: se cambian juntos.
- **El conductor:** `useDriverFareMoney` lee la comisión cobrada y el subsidio de la promoción; nunca se calcula con la tasa general (una empresa paga menos). Una lista usa `withPromoSubsidy`, y `null` ahí es «no se pudo leer», no 0. Antes de cobrar, `driverExpectedFare`.
- **Un dato que no se pudo leer es `null`, nunca 0.** El neto de un viaje, el total del período, la meta y la barra del día quedan en «—» con «Reintentar» (`SubsidyUnreadNotice`). El descuento de un lugar aliado vale solo para la cotización con la que se pidió (`usePartnerDiscount`): hasta su respuesta, el precio entero.
- **No se dice lo que no se sabe:** un recibo no afirma «tarifa mínima» (el servidor no la guarda, salvo la de zona) ni la franja de un viaje programado (el servidor guarda la de la hora en que se reservó).
- **Un lugar nuevo con precio** entra a las pruebas `fareEverywhere` de cada app, que leen los viajes de `@tricigo/screen-test/fare-rides`, con sus montos escritos a mano.
- **Antes de pedir, el orden es:** el precio, un renglón «km · ~min · ~$», las líneas de dinero, los motivos y, aparte, la espera (es una condición, no parte del precio). «(hora de Cuba)» sale en pantalla solo si el reloj del dispositivo marca otra hora (`deviceOnCubaTime`, `fare_detail.band_here`); el PDF y el correo lo dicen siempre.
- **La propina sale siempre de la billetera** (`add_tip`, 00386): en un pago mixto cuenta en la parte de TriciCoin, nunca en la de efectivo.
- **Una propina se manda solo con `giveTip`** (`packages/api/src/tip/giveTip.ts`), en la app, su versión web y tricigo.com; nunca con `rideService.addTip` directo. Hasta la 00818 el servidor cobra cada llamada, así que una propina cuya respuesta se perdió no se reenvía: `giveTip` lee el viaje antes, guarda en el dispositivo que salió una (`TipKeeper`) y ofrece «Comprobar». Con la 00818, `one_tip_per_ride()` responde que sí y se puede enviar otra vez: se cobra una sola. El total que se muestra es el del servidor, nunca una suma.

### El dinero del viaje en las dos apps: cuánto cobrar y cuánto queda (TG-109, 2026-12-10)

En un viaje en efectivo la plata pasa de mano en mano: las dos apps dicen la cifra y el método desde la oferta o la búsqueda hasta el cierre. Antes de que `complete_ride_and_pay` escriba `final_fare_cup`, toda cifra es aproximada y lleva «~»: la espera se suma al cerrar, una parada o la subida del pasajero cambian el precio, y en TriciCoin un saldo corto pasa el resto a efectivo (00637).

- **Conductor:** tres cifras con los mismos nombres en la oferta, el viaje, «¿Terminaste el viaje?», el cierre y el detalle del historial: «Cobras en efectivo», «Comisión» y «Te quedan» (`DriverPaymentLine`, sobre `driverPaymentView` de `apps/driver/src/utils/driverPayment.ts`). La oferta empieza por «Te quedan»; al llegar al destino y en el cierre, por el efectivo (o por «Te quedan» si no hay efectivo). En el viaje la línea va fija en el pie de la hoja, justo arriba de la acción del paso (ver «El pie de la hoja», abajo); durante el viaje van las cifras solas, y las notas (adónde va la comisión, «no le cobres») recién en el destino, en el contenido. Lo que TriciGo paga por un descuento se dice siempre junto a las cifras, porque sin eso no cuadran: en el viaje con `note_promo`, en la oferta con `home.offer_discount_covered` y en el cierre y el historial con su renglón. El cierre y el detalle muestran las cifras y, debajo, los renglones de TG-36 que suman lo mismo. El detalle va con `tone="light"` y `past` («Cobraste en efectivo», decisión del 23/12): en blanco el dorado no llega a 2:1, así que la cifra grande va en el naranja oscuro. Un viaje cancelado dice «No se cobró nada», en la lista también.
- **«~» es estimación, y solo antes del cobro:** hasta entonces también un 0 lleva «~» (un saldo corto, 00637, o «Ya terminé» sin respuesta, 00697, lo pasan a efectivo, y la espera se cobra en efectivo aunque un descuento haya dejado la tarifa en 0), salvo en un viaje de empresa. **Con el viaje cobrado nunca hay «~»:** se dice lo que guardó el servidor, y una comisión o un subsidio que no se pudo leer deja su cifra afuera, junto con «Te quedan» (la regla de TG-36: un dato no leído no es 0 ni se calcula).
- **`driverPaymentView` no calcula ningún precio:** toma `driverExpectedFare` (antes) y `driverFare` (después) de `farePresentation.ts`, las mismas funciones de los renglones, la lista, el PDF y el correo, así que dos pantallas no pueden decir dos netos del mismo viaje. Lo único que agrega es cuánto de la tarifa es efectivo, según el método: efectivo (la comisión sale del crédito TriciCoin), TriciCoin, mixto (`wallet_amount_cup` / `cash_amount_cup`, que nacen en 0: sin escribir, no se dice nada del efectivo) y empresa (00447). `driverExpectedFare` redondea como Postgres (`roundLikeServer`: `100 × 0.145` da 15, no 14). **Si cambia el reparto en `complete_ride_and_pay` o en el subsidio, cambian esas funciones y sus pruebas.**
- **El cierre usa la comisión que cobró el servidor:** la respuesta de `complete_ride_and_pay` deja `commission_amount` en el viaje de la pantalla, así no espera a `useDriverFareMoney`. Sin ella (el viaje lo cerró soporte) la lee del snapshot `final`, como el historial: la del `estimate` nunca se cobró.
- **Lo que TriciGo pagó por un descuento se lee del libro contable** (`withPromoSubsidy` en las listas y `getDriverPromoSubsidy` en un viaje, TG-36): la transacción `promo_subsidy:<viaje>` la crea `complete_ride_and_pay` con `created_by` = el conductor, y por eso `lt_select` lo deja leerla. Si no fuera así, devolvería 0 filas sin error: `promoSubsidyServer.test.ts` lee la migración más nueva que la escribe y falla si cambia. **Una pantalla nueva que diga lo que le dejó un viaje al conductor suma `promo_subsidy_cup`.** El monto de un renglón que suma (la propina, el subsidio) nunca se parte en dos: con texto grande baja entero, en Ganancias y en el detalle.
- **«GPS limitado»** sale solo cuando el servidor cobró por el rastro (`strict_parity_applied` false, un viaje sin snapshot) y dice la tarifa cobrada. Con el snapshot el precio es el acordado, haga lo que haga el GPS.
- **Pasajero:** `RidePaymentLine` dice el monto y el método desde la búsqueda hasta la llegada, «Paga ~X en efectivo» al llegar y, al cerrar, solo lo que la app sabe. La regla y los textos son uno solo para la app y la web (`ridePaymentView` y `ridePaymentTexts`, `packages/utils/src/ridePayment.ts`, textos `rider:ride_payment.*`): en un viaje dividido la app la muestra recién cuando leyó las divisiones de ese viaje (`useRideSplitsRead`, que reintenta; `splits={null}` es sin leer), en la búsqueda, el viaje y el cierre; la web lo muestra en `/track/[id]` debajo de los pasos y, al cerrar, en la tarjeta del precio, solo al pasajero; en un viaje dividido espera a leer las divisiones (si no, diría la tarifa entera como su parte). La tarjeta de dividir y la línea usan una sola lista (`useRideSplitRows` de `@tricigo/api`, la misma de `/rides/[id]`), que se lee cada 20 s mientras el viaje sigue (un invitado puede aceptar en cualquier paso) y, con el viaje cerrado, se vuelve a intentar sola si una lectura falla. Al cerrar, «cómo pagaste» lo dice solo `RidePaymentLine` (en la app y en la web reemplaza a la línea «Pagado …» / «Pago mixto» de TG-111), y aparece recién cuando `requesterOwnPayment` conoce la parte del que pidió: con las divisiones leídas y cada invitado ya cobrado; si no, diría el efectivo del viaje entero, con la parte de un invitado, como suyo. En un viaje dividido, «Tu parte» cuenta solo las invitaciones aceptadas, como el cobro, en las tres pantallas que la dicen (el viaje, la hoja de invitar y la tarjeta de la web): `isChargedSplit` de `@tricigo/utils`.
- **El pie de la hoja del viaje del conductor (2026-12-23):** la prueba en Android del 18/12 encontró que en el destino había que abrir la hoja para ver cuánto cobrar, y que camino al pasajero la barra de gestos pasaba sobre la comisión. La línea va en el pie fijo (`DraggableSheet.footer`), arriba de la espera de TG-160 y de la acción, en su forma corta (`DriverPaymentLine part="pinned"`: 44 px en camino, 76 en el destino, 96 con un descuento). `tripSheetSnapPoints` suma ese alto (`moneyH`) a las tres alturas de la hoja, así lo que se desplaza conserva su lugar. `fitsPinnedMoney` pide que, con la hoja arriba del todo, quede una fila de lo que se desplaza (llamar, chat, SOS): si la línea entera no entra, queda fija solo su cifra principal (`pinned-min`: en el destino, cuánto cobrar), y si tampoco entra, vuelve al contenido. Eso último pasa en 320 x 480 mientras se espera la confirmación del pasajero (TG-160): la espera y la acción van primero. **Algo nuevo en ese pie va dentro de `trip-step-pinned`,** que se mide, o la cuenta sale mal. La altura de la línea se recuerda mientras la vista sigue montada (`mountedMoneyPart`): React Native no vuelve a avisar por `onLayout` una caja que no cambió de tamaño, y al pasar de paso la cuenta quedaba en 0. `driverPaymentPanel.screen.test.tsx` lo prueba en 360 x 800 y 320 x 480 con 0, 24 y 48 px abajo, con alturas medidas en Chromium con la hoja de gorhom y las fuentes reales.
- Pruebas: `driverFareEverywhere.screen.test.tsx` (las cifras y los renglones del cierre, el detalle, la lista, Ganancias y el PDF, para cada viaje de `fare-rides`), `apps/driver/src/screens/__tests__/driverPayment*.screen.test.tsx`, `earningsHeadline.screen.test.tsx`, `packages/api/src/services/__tests__/promoSubsidyServer.test.ts`, `apps/client/src/screens/__tests__/ridePayment*.screen.test.tsx`, `apps/web/src/screens/__tests__/trackPaymentLine.screen.test.tsx` y `fareSplitShare.screen.test.tsx` (pasajero y web). Falta probar en un teléfono el pie nuevo del conductor (con botones de navegación y con texto grande) y el lector de pantalla.

### Ajustar saldo de wallet: usar `admin_adjust_wallet`, NUNCA `UPDATE wallet_accounts.balance` (verificado 2026-07-16)

El ancla USD del conductor (`wallet_accounts.anchor_usd_cents`) la mantiene **`trg_ledger_maintain_usd_anchor`, un trigger sobre `ledger_entries`** — NO hay trigger sobre `wallet_accounts`. Consecuencia: un `UPDATE` directo del `balance` **no toca el ancla** → queda respaldando un saldo que ya no existe y la próxima revaluación cambiaria regala o destruye valor.

```sql
BEGIN;
SELECT set_config('request.jwt.claim.sub', '<admin_user_id>', true);  -- el RPC exige auth.uid() = p_admin_user_id
SELECT admin_adjust_wallet('<target_user_id>'::uuid, 'tricicoin'::wallet_account_type,
                           -320733, '<motivo ≥3 chars>', '<admin_user_id>'::uuid);
COMMIT;
```

**Detalles del RPC:** acepta montos **negativos** (solo rechaza 0); soporta `customer_cash|driver_cash|corporate_cash|tricicoin`; un admin **no puede** ajustar su propia wallet. En **créditos** inyecta `anchor_directives` (`unbacked_cup_delta`) al metadata de la transacción; en **débitos** no, y el trigger reduce el ancla **proporcionalmente** (verificado: 330,733 CUP / $501.11 → 10,000 CUP / $15.15 = exactamente 10000/330733 del ancla). Deja rastro en `ledger_transactions` (type `adjustment`) + `admin_actions`.

**Desde el panel, una sola vez por intento (00864, TG-500, 2026-12-26).** El navegador repite solo un POST cuya conexión se corta, y la persona vuelve a apretar si no ve respuesta: el saldo se movía dos veces. Las ventanas de ajuste y de regalo llaman a `admin_adjust_wallet_keyed` y `admin_send_gift_keyed` con una clave (`useOncePerWindow`), que se queda en la pestaña hasta que la ventana abierta sabe que ya se usó: sirve también al cerrar la ventana o recargar la página. **La respuesta que llega a una ventana que ya se cerró nunca borra la clave**: puede haber otro envío en camino con la misma. `admin_refund_ride_commission_keyed` está lista, pero ninguna pantalla la usa. La copia recibe la respuesta del primero con `repeated: true`; con otros datos, o de otro admin, da `money_key_reused` y dice qué se hizo. Las claves están en `admin_money_receipts`, que nunca se borra. **Una operación de dinero nueva del panel va igual**: `_admin_money_claim` en el servidor y el hook en su ventana. Las tres funciones sin clave no cambiaron: por SQL, y en un panel abierto desde antes, cada llamada mueve el dinero.

### La vuelta de un pago con tarjeta dice el resultado real (00736, TG-133)

`/app/client/wallet`, `/app/driver/wallet` y `/recargar` las abre el proveedor con `?intent=<id>`, muchas veces en un navegador sin sesión. Decían «el saldo ya está acreditado» a todos, también a quien canceló.

- **`get_recharge_result(p_intent_id)`** (SECURITY DEFINER, abierta a `anon` a propósito) devuelve una sola palabra: `credited`, `refunded`, `confirming`, `canceled`, `declined`, `closed`, `unconfirmed` o `processing`, y NULL si no hay una recarga con ese id. El id es un uuid al azar y la respuesta no trae ningún dato de la persona ni del pago. **No agregarle columnas**: cualquiera con el enlace las leería.
- **Lo que no se puede leer está «en proceso», nunca «acreditado» ni «fallido».** `paymentService.getRechargeResult` devuelve `null` ante cualquier error. Sin la migración, solo el dueño con sesión ve el estado.
- **El tiempo nunca convierte un rechazo en un resultado.** El webhook acredita un pago que llega después de un rechazo, por tarde que sea (el 2026-05-23, 20 segundos después; es el único caso registrado). Una página ofrece pagar de nuevo solo con `canceled`, `declined` o `closed`, y los tres necesitan que NETOPIA haya dicho que ese pago terminó sin cobro: estado 4 (anulado) o 23 (vencido), guardado en `payment_intents.provider_closed_*`. Una fila `failed` cerrada con 4 es `canceled` (la persona canceló, y el aviso de NETOPIA la había dejado `failed`); con 23, `declined`. Sin `failed`, cualquiera de los dos es `closed`. No se sabe qué estado da NETOPIA después de nuestro `expire`: si diera 4, un rechazo cerrado por nosotros se leería como «se canceló». El 12, un rechazo común, no está documentado como definitivo.
- **`check-netopia-payment`** (Edge Function, `verify_jwt = false`) le pregunta a NETOPIA cuando la persona toca «Quiero intentar de nuevo» o «Salí sin pagar». Si NETOPIA dice que se cobró, le manda el aviso a `process-netopia-webhook`, que es lo único que acredita, con el monto, la moneda y la tarjeta tal como los dio el estado de NETOPIA: sin el monto, `process_recharge_payment` no lo compara con la recarga, y el aviso real que llega después se descarta por repetido. El webhook no borra una tarjeta guardada cuando un aviso llega sin ella. Sin respuesta de NETOPIA da 503, que no es un resultado. Ante un pago que no es de NETOPIA (Stripe) responde `unknown`, y la página dice que no se puede consultar desde ahí.
- **Dos interruptores en `platform_config`, apagados:** `netopia_close_enabled` deja pedirle a NETOPIA que cierre un pago en 1 o 12 (`/operation/expire`, que nunca usamos; encender solo cuando su soporte lo confirme), y `netopia_retry_unprocessed` acepta el estado 1 para pagar de nuevo si no hubo rechazo. Con el primero apagado, después de un rechazo la página muestra solo el contacto de soporte con la referencia del pago.
- **Un pago viejo no impide empezar otra recarga** desde la app, `/wallet` o `/recargar` sin `?intent=`. La regla vale en las páginas de resultado (`useRechargeResult` y `RechargePending`: `/app/*/wallet`, `/recargar`, `/wallet` y `/profile/corporate`).
- **Si los logs dicen `CRITICAL: intent … was paid after NETOPIA said it was closed`**, el 4 o el 23 no son definitivos. **Los interruptores no lo frenan:** un pago que NETOPIA ya da en 4 o 23 se guarda como terminado sin llamar a `expire`, así que con los dos apagados se sigue ofreciendo pagar de nuevo. Apagarlos solo frena el cierre de los pagos en 1 y 12. Para frenarlo hay que sacar ese estado de `netopiaStatusClass` (`_shared/netopia-status.ts`) y redesplegar `check-netopia-payment`: solo un deploy lo frena. Lo que ya quedó guardado sigue ofreciendo pagar de nuevo: borrar `provider_closed_at` y `provider_closed_status` con ese estado en los pagos que siguen sin resultado (`created`, `pending`, `failed` o `expired`).
- **Orden:** 00736, después `process-netopia-webhook` y `check-netopia-payment`, después la web. Plan: `docs/superpowers/plans/2026-12-10-recharge-retry-after-decline.md`. **Estado:** todo en prod desde el 2026-12-12 (00736: `20261212160446`), con los dos interruptores apagados.
- **Las apps todavía usan `pollIntentStatus`, que se detiene en el primer `failed`.**
- **Pagar con tarjeta desde Cuba:** `create-netopia-payment-intent` y `create-stripe-payment-intent` rechazan con 451 `region_unsupported` un pago desde CU, IR, KP o SY (`cf-ipcountry`), con un `detail` en inglés. `createRechargeIntent` lanza un error con ese código y un mensaje en español, que se reconoce con `isCardRegionRefusal` (`@tricigo/api`). `/wallet` y la hoja de recarga de la app avisan antes de pagar que la tarjeta funciona solo desde fuera de Cuba, con un enlace a `/recargar` (`wallet.recharge_cuba_notice`), y al final muestran su propio texto (`wallet.recharge_error_region`; en la app, en un diálogo, porque el toast muestra una línea). El cambio de la app sale con la 2.0.0. La recarga del conductor (`apps/driver/app/wallet/recharge.tsx`) dice lo mismo con los textos de `common` (TG-120): `/recargar` acredita el saldo de trabajo cuando el teléfono es de un conductor. Dice que un familiar «puede probar» y ofrece siempre soporte también: si la página, su proveedor o esa billetera están apagados lo sabe el servidor al pagar, y la app no lo adivina. `create-netopia-recharge-intent` y `create-stripe-recharge-intent` eligen la billetera con `rechargeRecipient` (`_shared/recharge-recipient.ts`): si no pueden leer el rol o la billetera, responden 503 y no cobran. **El aviso de cuenta suspendida del conductor lleva a soporte y no da un motivo:** `is_financially_eligible` lo cambia solo un admin (00833), y la app no sabe por qué.
- **El `?intent=` no va a Sentry:** `stripUrlSecrets` (`@tricigo/utils/sentryPrivacy`) tacha su valor, como el de los `*token`, porque con el id cualquiera lee el resultado de la recarga y pide la consulta a NETOPIA.
- **El monto de una recarga se lee con `checkRechargeAmount`** (`@tricigo/utils`): da un número solo si el servidor lo acepta (20 a 500 USD), así que no se muestra un total de algo que no se puede pagar.

### Proxy de pagos NETOPIA: las "caídas frecuentes" eran NETOPIA-side + flapping de alertas (v2 por capas, 2026-07-21)

**Diagnóstico verificado.** El VPS/squid/nginx NO se caían (nginx 4 semanas up; squid solo reiniciado por el propio watchdog). Todos los eventos "CAÍDO" desde 2026-07-02 fueron del lado de NETOPIA o transitorios de 1 probe:
- **2026-07-20 (~40 min, único incidente real):** el edge de NETOPIA aceptaba el túnel pero colgaba `/ui/card` — squid access.log muestra `TCP_TUNNEL/200` con duración ≈25000ms (el `--max-time` del probe). `/pay/` vía nginx respondía 404 normal al mismo tiempo. Los 4 restarts de squid del watchdog no curaron nada.
- **2026-07-21:** NETOPIA devolvió **502 en `/pay/`** (3 requests). Cero `connect() failed` hacia mobilpay en el error.log de nginx (que SÍ los loguea para otros upstreams) ⇒ el 502 vino del upstream.
- El alerting v1 **flapeaba**: 2 reporters con alcances distintos (watchdog: squid+npproxy; edge-probe: solo npproxy) sobre UNA key → 10 correos por 1 incidente; y 1 solo probe fallido ya emailaba.

**v2 (mig 00510 + EF `proxy-health` + `ops/squid/healthcheck.sh`):** estado por capa con un solo writer c/u (`netopia_proxy_health_squid`/`_npproxy` ← watchdog; `_edge` y `_tunnel_public` ← edge-probe; la key vieja `netopia_proxy_health` queda como rollup worst-of), estados `ok|down|upstream|config` — `upstream` = NETOPIA rota, verificado con **sondas directas desde el VPS** (si NETOPIA falla con y sin el proxy, el proxy es inocente) → NO tocar el VPS; `config` = configuración rota: 403 drift de `x-proxy-secret`, **o** la sonda ni pudo correr por secreto ausente (`NP_PROXY_SECRET` sin setear / `hmac_secret` vacío — HTTP `-` en el journal; ojo: `hmac_secret` vacío también rompe el checkout real, el helper de squid lee el mismo archivo). Debounce: `netopia_proxy_alert_after_s` (default 600s) de caída continua antes del ÚNICO correo; recovery solo si alertó; `edge` solo alerta si el watchdog lleva >15 min mudo (= VPS entero caído). El watchdog **ya NO reinicia** squid/nginx en `upstream`/`config` (solo `down` real, 2 strikes, contadores por capa).

**El túnel visto desde afuera (`tunnel_public`, TG-491, 2027-01-02).** El watchdog del VPS prueba el túnel por `127.0.0.1`, así que decía `ok` con el puerto cerrado para todos los teléfonos. El VPS tiene **dos cortafuegos**: `ufw` dejaba pasar el 13128 y `firewalld`, que llegó con el panel del hosting en febrero de 2026, lo rechazaba. Está abierto desde el 2027-01-02, con el OK de Eduardo.
- `proxy-health?probe=1` (cada 5 min, desde Supabase) abre el túnel con la dirección y la credencial que `mint-netopia-proxy-credential` les da a las apps, que pesan más que `netopia_proxy_host` de `platform_config`. 200 es bien; 407, que los dos secretos difieren (`NETOPIA_PROXY_HMAC_SECRET` en Supabase y `/etc/squid/hmac_secret`); `000`, que el puerto no abre. Con `netopia_proxy_enabled` apagado queda en `off` y no avisa. No avisa dos veces de lo que ya cuenta otra capa.
- **La sonda y la función de la credencial dicen lo mismo:** si cambia la dirección, el puerto o la firma en una, cambia en las dos (`_shared/netopia-tunnel-probe.ts`). Lo comprueba `supabase/functions/proxy-health/index.test.ts`, que corre las dos.
- **Cerrar el puerto:** primero `netopia_proxy_enabled = false` y después `firewalld`. Comandos y tabla de respuestas: `ops/squid/README.md` § "The two firewalls" y § "Health states". **Mirar si está abierto siempre desde otra máquina**, nunca desde el VPS.

**Ante un correo de alerta:** el correo ya dice la capa, la clasificación y la acción. Si dice `upstream` → esperar a NETOPIA, no tocar nada. Diagnóstico manual: `journalctl -t tricigo-proxy-health -n 30`; squid access.log con `TCP_TUNNEL/200` + ~25s = NETOPIA colgada (no squid); `SELECT key, value FROM platform_config WHERE key LIKE 'netopia_proxy_health%'`. El deploy de la EF lleva tres archivos: `index.ts`, `_shared/service-key.ts` y `_shared/netopia-tunnel-probe.ts` (verify_jwt=false — el watchdog manda SOLO `x-proxy-alert-secret`, sin JWT; si verify_jwt quedara en true, el gateway 401ea los reportes del VPS). El script del VPS se aplica con `scp ops/squid/healthcheck.sh root@187.77.214.236:/etc/squid/healthcheck.sh`.

### Tarifa declarada por el cliente, promos, referidos y regalos (00631, 2026-10-07)

El cliente manda `rides.estimated_fare_cup` al crear el viaje, el snapshot `estimate` guarda ese número como contrato y `complete_ride_and_pay` cobra eso. Con una promo mayor que la comisión (SUPERFLA y BIENVENIDA son 25 %, la comisión 15 %), el subsidio de la promo le paga al conductor más de lo que la plataforma se queda: un pasajero y un conductor de acuerdo pueden acuñar el 10 % de la tarifa que inventen. Medido en prod en un bloque revertido: un viaje de 300 m pedido a 1.000.000 CUP con SUPERFLA dejó al conductor +100.000 en `tricicoin`. La cuenta para cualquier promo de porcentaje p: el conductor queda con `(p − 0,15) × tarifa`.

- **Techo al crear el viaje** (`tg_rides_validate_estimated_fare`, solo para un JWT que no es admin): la banda más cara del servicio (máximo de base, por km, por minuto y mínima entre sus `pricing_rules` activas y su fila de `service_type_configs`) sobre una ruta de 4 × la distancia en línea recta + 5 km a 10 km/h, por el recargo, por 1,5. En 234 viajes con tarifa, el más alto quedó en 0,50 del techo (p99 0,26). Pasarlo da `P0001` con DETAIL `fare_above_ceiling` y un MESSAGE en español, que `createRide` convierte en `AppError` `FARE_ABOVE_CEILING`. `surge_multiplier` queda en [1, 3], el rango de `get_weather_surge()`. **Si se suben las tarifas o se agrega un multiplicador** (experimentos de precio, un recargo nuevo), revisar que siga cabiendo con margen: la consulta que midió el 0,50 está en la descripción del PR #1103.
- **La promo se fija al crear el viaje.** Un UPDATE de un cliente no puede cambiar `promo_code_id` (vuelve al valor anterior, sin error) y no puede subir la parte de promo del descuento, solo bajarla. Antes, poner la promo con un UPDATE la aplicaba sin consumir un uso (una promo de uso único servía para todos los viajes), y un recálculo después de una parada lejana aplicaba el porcentaje también al recargo de la parada. El cambio de tipo de soporte (00628, bandera `app.force_discount_recompute`), los admins y el service role recalculan libres.
- **Referido de pasajero:** un viaje que maneja el referidor o el referido no paga el bono; cuenta el primer viaje completado del referido con otro conductor, igual que el camino del conductor (00615).
- **`admin_send_gift`** no deja que un admin se regale a sí mismo (`DETAIL gift_to_self`), igual que `admin_adjust_wallet`.
- **`referrals` se escribe solo con sus funciones** (todas SECURITY DEFINER): se borró `ref_insert` y `anon`/`authenticated` perdieron INSERT, UPDATE, DELETE y TRUNCATE.
- **Límite conocido (solo builds anteriores a la 00633):** esos builds cotizan un viaje con paradas por la ruta completa, pero el techo solo ve origen y destino, así que una parada a más de ~2,5 km de un viaje corto lo puede pasar (1 viaje con paradas en 120 días, en 0,16 del techo). Desde la 00633 las apps crean el viaje con la tarifa directa y el límite desaparece.
- **Estado: aplicada completa en prod el 2026-10-07, en dos partes.** La parte 1 (las cuatro funciones y el REVOKE) entró por MCP como `00631_free_money_guards_part1_additive`. El `DROP POLICY ref_insert` se cortó dos veces por MCP y el dueño lo pegó en el SQL Editor; por eso no figura en `schema_migrations`. Verificado por objeto: los cuatro cuerpos con los md5 de git, los tres triggers activos, `referrals` solo con `ref_select` y sin escritura para `anon`/`authenticated`. Probado en prod con un pasajero real en bloques revertidos: la tarifa inflada se rechaza, la honesta entra, el recargo 10 queda en 3, la promo no se agrega ni se quita por UPDATE, el recálculo tras una parada lejana no sube el descuento y el autorregalo de admin se rechaza.
- **La 00631 necesita la 00628 antes:** las dos parchean `tg_rides_validate_promo_discount`, y la guarda de la 00628 rechaza cualquier cuerpo que no sea el anterior a ella. Ensayo: `supabase/tests/00631/run.sh` (RED: 13 fallos; GREEN 39/39 con 5 pruebas negativas). El andamio necesita PostGIS (`apt-get install postgresql-16-postgis-3`).

### Paradas: se cotizan como tarifa directa + el recargo del servidor (00633, 2026-10-07)

El recargo por paradas lo pone el servidor: `trg_recalc_fare_on_waypoint_change` → `recalc_ride_estimate_with_waypoints` → `_waypoint_pricing` (00386). Suma `(línea recta origen → paradas → destino − línea recta origen → destino) × 1,3 × per_km_rate_cup de service_type_configs × recargo` sobre `pre_waypoints_total`, cada vez que se inserta, cambia o borra una parada. Ese cálculo se diseñó para "Agregar parada" durante el viaje, pero corre igual para las paradas que se cargan al reservar.

- **El bug (reproducido en prod en un bloque revertido):** la app y la web cotizaban la reserva por la ruta completa con las paradas, creaban el viaje con ese precio y después insertaban las paradas, así que el servidor volvía a sumar el desvío. Del Capitolio al Hotel Nacional pasando por la Plaza: cotizado en 9.000, cobrado 10.516. Nunca se reservó un viaje con paradas en prod (el único que hubo agregó la parada después), así que nadie lo pagó.
- **Ahora:** con paradas, `getLocalFareEstimate` cotiza la tarifa por la ruta **directa** y le suma `preview_stops_surcharge` (00633, la fórmula de `_waypoint_pricing` antes de que exista el viaje; el ensayo comprueba que coinciden en 500 viajes al azar). La distancia y el tiempo que ve el pasajero siguen saliendo de la ruta con paradas. `FareEstimate.stops_surcharge_cup` lleva el recargo y `createRide` inserta `estimated_fare_cup − stops_surcharge_cup`, así el servidor lo suma una sola vez. Mientras falte la función (`PGRST202`), el dispositivo usa la misma fórmula con haversine, que puede diferir en unos pesos.
- **Los descuentos se calculan sobre la tarifa sin paradas.** El servidor aplica la promo, el lugar aliado y el viaje compartido sobre el precio con el que se crea el viaje, y desde la 00631 un recálculo del cliente nunca sube la promo. Toda vista previa de descuento parte de `discountBaseCup(estimate)` (`@tricigo/utils`), nunca de `estimated_fare_cup`.
- **Builds anteriores** siguen cotizando por la ruta completa y cobrando el desvío dos veces hasta que se actualicen. Lo arregla el build nuevo de la app y el deploy de la web; el servidor no cambió.
- **Estado:** 00633 aplicada en prod el 2026-10-07 por MCP (`00633_preview_stops_surcharge`, md5 `a5ee2672…`). Probado en prod en un bloque revertido con un pasajero real: cotización 7.484 + 1.516 = 9.000, y el snapshot cobrado quedó en 9.000.
- Ensayo: `supabase/tests/00633/run.sh` (13/13).
- **La vuelta a la bahía en el recargo (00829, TG-89).** Con `vehicle_routes_enabled` encendido, un tramo entre las dos orillas cuenta la vuelta para las motos, los triciclos y la bicicleta (`_vehicle_path_m`), en la cotización y en el cobro. Apagado, los números son los de antes. **Cada viaje guarda la regla con la que se pidió** en `ride_pricing_snapshots.stops_around_bay`: el recargo se recalcula cada vez que cambia una parada, también cuando el conductor la marca, y sin esa columna encender el interruptor le cambiaría el precio a un viaje en curso. **Encenderlo solo cuando poca gente use una versión sin #2076:** esas apps cobran el viaje directo por el túnel y el servidor lo da por pagado con la vuelta, así que una parada en la otra orilla sumaría menos que hoy. La línea de la bahía está en `_vehicle_path_m`, en `_vehicle_bay_detour_km` (00813) y en `BAY_CUT` (`vehicleRouteRules.ts`): se cambian juntas. Una migración que redefina `_waypoint_pricing` o `preview_stops_surcharge` conserva las líneas `-- 00829`. **Apagarlo no llega a todos al instante:** una app que ya lo leyó encendido sigue cobrando la vuelta si la lectura siguiente falla, hasta que pueda leerlo o se vuelva a abrir (#2181). Ensayo: `supabase/tests/00829/run.sh`. **Estado:** aplicada en prod el 2026-12-26 (`20261226193128`).
- **Una parada que la empresa no puede pagar no se guarda (00834).** `tg_recalc_fare_on_waypoint_change` se traga los errores del recálculo para no frenar un viaje en curso, y se tragaba también el rechazo de `tg_rides_validate_corporate` (tope por viaje, presupuesto, saldo, alguien que dejó de ser empleado, empresa suspendida): la parada quedaba sin recargo y el conductor hacía el desvío gratis. Desde la 00834, al **agregar** una parada ese rechazo (P0001 con DETAIL `corporate_*`) sale tal cual, con el texto «No se puede agregar la parada. …»; las apps lo muestran con `isRideRefusedByCompany`. Una reserva con paradas se rechaza entera.
  - Todo otro error del recálculo sigue sin frenar nada, y tampoco se frena al conductor que marca una parada ni al pasajero que quita una. Hasta la 00851, si la empresa rechaza el viaje cuando se quita una parada, la tarifa conserva el recargo de esa parada; con ella aplicada, baja.
  - Un rechazo nuevo de `tg_rides_validate_corporate` lleva un DETAIL que empieza con `corporate_`, o la parada vuelve a quedar gratis.
  - **La app 1.8.1** reserva las paradas en un segundo pedido e ignora su error, pero no puede elegir una empresa (nada llama a `setCorporateAccount`): los viajes de empresa se piden en la web, que manda el viaje y sus paradas juntos.
  - Aplicarla antes de encender `vehicle_routes_enabled` (00829). Cuerpo tras 00834: `261c21e4…/957`; una migración que lo redefina conserva sus líneas `-- 00834`. Ensayo: `supabase/tests/00834/run.sh`. **Estado:** aplicada en prod el 2026-12-26 (`20261226033612`).
- **La distancia y los minutos de un viaje con paradas (00795, TG-353).** Hasta la 00795 el recálculo también reescribía `estimated_distance_m` con 1,3 × la línea recta por las paradas y `estimated_duration_s` a 25 km/h, en cada escritura de `ride_waypoints` (también la llegada del conductor a una parada): una moto reservada a «5.1 km · ~16 min» buscaba con «~9 min». Desde la 00795:
  - `ride_pricing_snapshots.pre_waypoints_distance_m` guarda la distancia mostrada menos el desvío de las paradas (`_waypoint_pricing().extra_road_m`, el mismo del recargo), al lado de `pre_waypoints_total`. Cuando cambian las paradas, la distancia es esa base + el desvío nuevo, nunca menos que la línea recta por las paradas que quedan, medida como la app (`_haversine_m`, una copia de `haversineDistance`).
  - Las paradas de la reserva (contrato creado en la misma transacción, o paradas que llegan antes de cualquier recálculo y fuera de `in_progress`, donde la app ofrece «Agregar parada») conservan la distancia de la app al metro. La única excepción es la regla de `plausibleRoute`: una distancia más de 100 m por debajo de la línea recta por las paradas (medida como la app) no es una ruta por ellas, y sube a esa línea. Una app actual ya la subió, así que sus rutas nunca se tocan; la reserva de una app vieja sin router, que dejaba afuera las paradas, sube (los resúmenes del viaje limitan lo recorrido a 1,5 × lo estimado). No adivinar de dónde salió un número por su valor: la revisión cruzada encontró casos borde en cada intento. Desde TG-353 la app, sin router, también mide pasando por las paradas. La regla se aplica sobre la distancia que reservó la app (`booked_distance_m`, guardada la primera vez), así las paradas insertadas de a una terminan igual que en un solo INSERT. Con el mismo desvío (la llegada o la salida de una parada) no cambia nada.
  - **El recálculo bloquea la fila del viaje al empezar** (`FOR NO KEY UPDATE`): dos escrituras de paradas del mismo viaje a la vez (el pasajero agrega una mientras el conductor marca llegada) ya no calculan con un conjunto viejo. Antes podía perderse el recargo de la parada nueva. El orden de bloqueo es el de siempre (la parada, después el viaje).
  - La vista previa de «Agregar parada» de la web dice los minutos que suma la parada con `addedTripMinutes` (`@tricigo/utils`): la diferencia entre los dos totales que va a mostrar el viaje, con la velocidad del vehículo. Antes decía 25 km/h para todos.
  - **Una distancia reservada de más de 200 km no se conserva:** vale la medida del servidor (1,3 × la línea por las paradas), como antes de la 00795, y lo mismo si agregar una parada pasa de ahí y la medida del servidor no. La distancia la escribe el cliente: una declarada enorme desbordaba la suma, `tg_recalc_fare_on_waypoint_change` se tragaba el error y las paradas salían gratis. 200 km es el tope de `tg_rides_validate_actuals` al terminar un viaje (TG-397). Los minutos reservados siguen la misma regla con el otro tope de esa función, 8 horas: unos enormes desbordaban su `estimated_duration_s * 3` y el conductor no podía terminar el viaje. La 00795 hace además esas dos multiplicaciones en `bigint` (cuerpo `90f23c96…`; era `801600c0…`), así que tampoco falla un viaje sin paradas.
  - Los minutos cambian solo cuando cambia la distancia, con `_vehicle_trip_duration_s`, una copia en SQL de `calculateTripDuration`. **Si cambia `SPEED_PROFILES` o el cálculo, cambia también la copia** (nueva migración y `supabase/tests/<n>/durations.psv`): `tripDurationSql.test.ts` falla si no (también con `haversineDistance` y `haversine.psv`).
  - La tarifa, el recargo y la comisión no cambiaron. Un viaje sin contrato de precio sigue con los números viejos.
  - Cuerpo tras 00795: `recalc_ride_estimate_with_waypoints` `6aeb8724…`. Una migración que lo redefina parte de este cuerpo y conserva sus líneas `-- 00795` y `-- 00708`; si no, la distancia vuelve a la línea recta sin ningún error. Ensayo: `supabase/tests/00795/run.sh`.
  - **Estado: aplicada en prod el 2026-12-24** por MCP (`20261224042002`), después de un ensayo en prod dentro de un bloque revertido (reserva con parada, parada agregada en el viaje, cobro y comisión iguales, viaje con estimado enorme terminado). Verificado por objeto: los cuerpos con los md5 de arriba, sin `\r`, y `anon`/`authenticated` sin EXECUTE en las tres funciones.

### El máximo de 50 km cuenta las paradas (TG-397, 2026-12-23)

Decisión de Eduardo del 23/12. El límite miraba solo recogida y destino: con dos paradas lejanas, un viaje pasaba de 200 km y el conductor no lo podía terminar, porque `tg_rides_validate_actuals` rechaza esa distancia.

- **La regla:** recogida → paradas → destino, en línea recta entre puntos, no puede pasar de `RIDE_CONFIG.MAX_DISTANCE_M`. Está en un solo lugar, `rideTooFarCause` (`packages/utils/src/rideLength.ts`), que dice qué cambiar: `ends` (recogida o destino) o `stops` (una parada). El error es `RIDE_TOO_FAR` en los dos casos, con la causa en `details.cause`; `getErrorMessage` elige el texto.
- **Dónde se aplica:** al cotizar (`getLocalFareEstimate`), en la hoja de reserva (`tooFarToRide`) y al agregar una parada durante el viaje, dos veces: en la vista previa (`estimateWaypointAddition`) y justo antes de guardarla (`addWaypointToActiveRide`), con las paradas que el viaje tiene en ese momento. La lista de la pantalla no alcanza: carga por su cuenta y puede llegar después de la vista previa. Si las paradas no se pueden leer, no se guarda nada; si la parada no entra, sigue en pantalla para cambiarla.
- **El servidor no la aplica, a propósito.** La app 1.8.1 inserta el viaje y después sus paradas, e ignora el error del segundo pedido: un rechazo la dejaría reservar sin la parada y sin avisar, también a quien vuelva con ella meses después de la 2.0.0. Y medir bien obliga a bloquear el viaje antes que la tarifa, al revés de lo que hace el recálculo al llegar a una parada o al quitarla. A cambio protege poco: el recargo por paradas ya se cobra, y a un viaje así lo puede completar soporte desde `/rides/[id]/assist` (el límite de 200 km no corre para el equipo).

### Un viaje con billetera que no alcanza se cobra en efectivo (00637, 2026-10-07)

`complete_ride_and_pay` debitaba la billetera del pasajero sin mirar el saldo. Si no alcanzaba, el CHECK `wallet_accounts_customer_balance_non_negative` abortaba con 23514, el viaje quedaba `in_progress` y la app del conductor reintentaba tres veces y mostraba el error crudo. Nada retiene el saldo durante el viaje, así que puede faltar por un regalo enviado en medio del viaje (reproducido en prod), por la espera, por una parada agregada o, en un viaje dividido, porque un invitado vació su billetera.
- **Ahora un viaje TriciCoin sin división que la billetera no cubre** (tarifa más prima) se completa como `mixed` con `wallet_ratio = 1`: la billetera paga lo que tiene y el conductor cobra el resto en efectivo. Su tricicoin recibe la parte de billetera menos la comisión, como en cualquier viaje mixto.
- **En un viaje dividido**, cada pagador paga de su billetera hasta su parte y lo que falta es efectivo. Ninguna billetera paga más que su parte: lo que no cubre un invitado no se le pasa al que pidió el viaje. Mientras las billeteras alcancen, el cobro es idéntico al de antes.
- **`payment_method` pasa a `mixed`**, y la app, la web y los recibos ya muestran "X TriciCoin + Y efectivo". La app del conductor toma el método de la respuesta del RPC desde este build. Las versiones instaladas muestran el resumen de TriciCoin sin el aviso de cobrar efectivo.
- **`enforce_ride_update_columns` bloquea cualquier cambio de `payment_method` hecho con el JWT de un usuario, aunque lo haga una RPC**: es SECURITY DEFINER, así que adentro `current_user` siempre es su dueño y no distingue. Ahora deja pasar solo `tricicoin → mixed` en un viaje `completed`, y solo con la bandera de transacción `app.ride_payment_to_mixed`, que `complete_ride_and_pay` pone alrededor de ese UPDATE y nada más. Un UPDATE crudo de cliente igual no llega: la verja de 00634 lo rechaza antes. Si otra RPC necesita una excepción en un trigger de protección SECURITY DEFINER, usar el mismo patrón: una bandera propia, puesta justo alrededor de la escritura.
- **Seguro de viaje:** `tg_rides_validate_insurance` le ponía prima a cualquier viaje que mandara `insurance_selected = true`, aunque el flag `trip_insurance_enabled` no existe y las apps no ofrecen el seguro. En un viaje en efectivo la prima salía del tricicoin del conductor (en la prueba perdió 400 en un viaje de 2.000: 300 de comisión y 100 de prima). Ahora solo se cobra con el flag encendido. Antes de encenderlo hay que decidir quién paga la prima en efectivo y qué pasa cuando la billetera no cubre ni la prima: ese débito sigue fallando por el CHECK. Un viaje TriciCoin le reserva lugar en la billetera; uno dividido, no.
- **Ensayo en prod dentro de un bloque revertido:** 11 viajes completados antes y después del parche, con el ledger cuadrado contra cada saldo. Antes fallaban 5 con 23514; después cierran los 11, y los 4 sin seguro que ya cerraban quedan idénticos. Además, 5 pruebas negativas del permiso nuevo y un control positivo. Cuerpos tras 00637: `complete_ride_and_pay` `dc8ddf90…/31111`, `enforce_ride_update_columns` `31af7a0b…/4179` y `tg_rides_validate_insurance` `37cce0bf…/685`.
- **Estado:** aplicada en prod el 2026-10-07 por MCP, registrada como `20261007244824 00636_wallet_shortfall_pays_cash`: se escribió como 00636 y en git pasó a 00637 porque #1110 (`00636_rate_limits_retention`) se aplicó 9 minutos antes. Los comentarios dentro de los cuerpos dicen 00636, que es lo que tiene prod. Verificado por objeto: los tres cuerpos con los md5 de arriba, sin `\r`, y los ACL sin cambios.
- **Para ensayar en prod una función de dinero grande** sin transcribir 30.000 caracteres a un andamio local: un `DO` que crea funciones `pg_temp` de escenario y las corre antes y después de hacer `EXECUTE` de la migración, y que termina con un `RAISE EXCEPTION` que devuelve los resultados y deshace todo. Cada escenario abre un subbloque, arma el viaje, actúa con `SET LOCAL ROLE authenticated` y los claims, junta los cambios de saldo y las sumas del ledger, y cierra con un `RAISE` propio que deshace solo ese escenario. Las variables de plpgsql sobreviven a ese rollback, así que se puede devolver el resultado.

### Recargas NETOPIA: solo el servidor escribe `payment_intents`, y una devolución sin saldo queda registrada (00639, 2026-10-08)

- **`payment_intents` lo escriben solo las Edge Functions.** La política `pi_own_insert` (00020) dejaba a cualquier usuario con sesión insertar intentos con el estado, el monto, el proveedor y el ntpID que quisiera. Ninguna app lo usaba. Medido en prod en un bloque revertido: una pasajera insertó un intento "completado" de 9.999.999 CUP con el ntpID de una recarga real. El webhook rechaza un IPN cuyo ntpID ya está en otro intento (§2a), así que esa fila le bloqueaba el IPN de devolución o de contracargo a la recarga real: la plata volvía a la tarjeta y se quedaba en la billetera. Esas filas también aparecían como pagadas en el historial y en la lista de pagos del panel. 00639 borró la política, y `anon`/`authenticated` quedaron solo con SELECT.
- **Un ntpID por intento** (índice único parcial `payment_intents_provider_txn_key`). El §2a solo protege si todo ntpID pagado está guardado en su intento. Por eso, si NETOPIA no devuelve el ntpID o no se pudo guardar, `create-netopia-payment-intent` y `create-netopia-recharge-intent` cortan el pago (502) y no devuelven el link.
- **Devolución sin saldo.** `process_recharge_refund` descuenta el USD devuelto a la tasa del día. Si el pasajero ya había gastado la recarga, el descuento violaba el CHECK de saldo no negativo (23514, reproducido en prod). El webhook respondía 500, NETOPIA reintentaba hasta rendirse y la devolución no quedaba registrada en ningún lado. Ahora:
  - se descuenta lo que haya en la billetera del pasajero, hasta dejarla en 0;
  - lo que falta queda como `refund_shortfall_cup` en la metadata del ledger y en el `error_message` del intento;
  - la billetera queda sin ancla USD y sin `unbacked_cup` (si no, la revaluación siguiente le reconstruía saldo);
  - llega un correo a `business_notification_email`, por `cron_http_post` con la etiqueta `refund-shortfall-alert`.

  Las billeteras de conductor (`tricicoin`) y de empresa (`corporate_cash`) pueden quedar negativas y se siguen descontando completas. Para listar las devoluciones sin cubrir: `SELECT id, user_id, error_message FROM payment_intents WHERE error_message LIKE 'refund_shortfall:%';`. **Lo que faltó se descuenta de su próxima recarga (00860, TG-493, decisión de Eduardo del 2026-12-25);** la cuenta no se bloquea y un regalo no se toca:
  - lo que debe queda en `payment_intents.shortfall_cup` de la recarga devuelta, fijo en TriciCoin; lo que ya se cubrió, en `shortfall_recovered_cup`, y lo que cubre una recarga nueva, en su `recovers_cup`. Para saber quién debe: `SELECT user_id, sum(shortfall_cup - shortfall_recovered_cup) FROM payment_intents WHERE shortfall_cup > shortfall_recovered_cup GROUP BY 1;`
  - **nadie pierde un TriciCoin que no se le dijo antes de pagar.** La pantalla lee `getRechargeShortfall()` y manda en `shortfall` lo que dijo: lo que falta, lo que se descuenta de esta recarga y lo que llega. Si no son esos números con la tasa con la que se crea el pago, la función responde 409 `recharge_shortfall` con los correctos y no abre el pago. Si otra recarga ya cubrió lo que faltaba, tampoco lo abre cuando llega menos de lo que la pantalla dijo. Una función nueva que abra una recarga del propio pasajero usa `_shared/recharge-shortfall.ts`;
  - `process_recharge_payment` acredita la recarga entera y `_recover_recharge_shortfall` saca la parte acordada en otro movimiento (`reference_type = 'recharge_shortfall'`, «Descuento por una recarga devuelta»). Si eso falla, también por tiempo (`query_canceled`, que `WHEN OTHERS` no atrapa), la recarga queda acreditada entera, el error va a `rpc_attempt_log` y se debe para la próxima;
  - **lo que falta se cuenta en los dólares que respaldan la billetera** (`anchor_usd_cents` y después `unbacked_cup`), nunca en el saldo, que se revalúa una vez por noche: el mismo gasto debe lo mismo antes y después de la noche, suba o baje el dólar. La devolución quita los dólares que puso la recarga, que su acreditación deja en `anchor_directives` (con otra tasa al pagarse no son los de la tarjeta), y escribe ella misma lo que queda detrás, porque el trigger no lee un movimiento de 0. Antes pone la billetera al día con la tasa del momento, igual que la noche y contra `platform_fx_reserve` (que bloquea antes que la billetera, como la noche), así lo que queda es lo que la respalda. Vale también para conductores y empresas;
  - el `refund_shortfall_cup` que haya dejado la 00639 no se convierte en deuda: contaba el cambio del dólar como gasto. Antes de aplicarla, mirar si hay alguno (consulta en el plan);
  - una recarga que paga otra persona (`/recargar`, un admin) llega entera. A los conductores y a las empresas no se les descuenta de la próxima: lo que gastaron de una recarga devuelta deja su billetera negativa. Esa deuda queda en `debt_cup` y la noche no la perdona. No pasó nunca (0 devoluciones y 0 billeteras negativas al 2026-12-25);
  - Ensayo: `supabase/tests/00860/run.sh`. **Estado:** aplicada en prod el 2027-01-02. `create-netopia-recharge-intent` y `create-netopia-payment-intent` salieron ese mismo día.
- **El webhook ya no deja una recarga trabada si falla el abono** (era #840). Antes el intento quedaba en `processing`, y cada reintento de NETOPIA se respondía como "ya procesado": tarjeta cobrada, billetera sin acreditar. Ahora:
  - si `process_recharge_payment` falla, el intento vuelve a `pending`, nunca a `failed` (eso dispararía de nuevo el push y el correo de pago fallido);
  - si otra ejecución tiene el intento en `processing` hace menos de 10 minutos, se responde 503 para que NETOPIA reintente;
  - también se responde 503 si una entrega no pudo tomar el intento y al releerlo lo encuentra otra vez reclamable (`pending`, `created`, `failed` o `expired`): otra ejecución lo tenía y lo devolvió entre el reclamo y la lectura, porque falló su abono. Con un 200, esa entrega quedaba cerrada sin acreditar (lo reprodujo la revisión cruzada de #1316 con dos entregas a la vez);
  - un `processing` más viejo se puede volver a tomar.

  El abono es idempotente, así que tomarlo dos veces nunca acredita dos veces. La lógica está en `_shared/payment-intent-claim.ts`, y el handler tiene tests en `process-netopia-webhook/index.test.ts`.

  `process-stripe-webhook` tenía el mismo error: si fallaba el abono, el intento quedaba en `processing` y Stripe nunca volvía a acreditar. Lo encontraron las pruebas de TG-47, y desde el arreglo del 2026-12-04 usa el mismo reclamo. Un webhook nuevo de pago tiene que usar `_shared/payment-intent-claim.ts` y no armar su propio reclamo.
- **#842** (autenticar los IPN de fallo) quedó cubierto por el cambio del 2026-10-06: un IPN de fallo con otro ntpID se ignora.
- **Ensayo:** `supabase/tests/00639/run.sh` (RED: 11 fallos; GREEN 27/27, con 4 pruebas negativas y una copia CRLF).
- **Estado (2026-10-08).** La parte sin borrados entró por MCP como `00639_recharge_intents_server_only_part1_additive`: el REVOKE, el índice único, la alerta y el parche de `process_recharge_refund` (md5 `f9a2baa4…`; la alerta, `03ef5e2f…`). Con eso los clientes ya no pueden insertar, porque no tienen el GRANT. La parte 2 (`DROP POLICY pi_own_insert` y `DROP INDEX idx_payment_intents_stripe_pi_id`, el índice viejo no único) se cortó dos veces por MCP esperando la aprobación y quedó para el SQL Editor. Para saber si ya se aplicó, revisar `pg_policy` de `payment_intents`: debe quedar solo `pi_own_select`. Edge Functions desplegadas: `process-netopia-webhook` v39, `create-netopia-payment-intent` v37 y `create-netopia-recharge-intent` v12, las tres idénticas al repo. Ese deploy también subió el texto en tuteo de `_shared/fx-freshness.ts`, que #1106 cambió sin redesplegar. Probado en prod en bloques revertidos:
  - el insert de un cliente da `42501`;
  - una devolución de $100 sobre una billetera de 46.593 CUP descuenta lo que hay, registra 30.407 de faltante, deja la billetera en 0 sin ancla y encola 5 correos;
  - una devolución que la billetera cubre queda igual que antes.
- **Cuando la parte destructiva de una migración de seguridad tiene que esperar, separar el cierre del agujero de la limpieza.** Si el cierre es un REVOKE, entra sin aprobación, y los DROP pueden esperar sin dejar nada abierto.

### La moneda se llama «TriciCoin» en todo lo que se ve (TG-81, 2026-12-08)

Decisión de Eduardo: un solo nombre visible, también para el saldo del conductor (antes «Crédito» y «Crédito de comisión»). En el pasajero había cuatro: «TriciCoin» en la pestaña, «Créditos de viaje» en la billetera, «TC» en el saldo y «TRC» en los precios.

- **Los montos pasan por los formateadores de `@tricigo/utils`** (`formatTRC`, `formatTriciCoin`, `formatTriciCoinUsd`, `formatCurrency`), que usan `TRICICOIN_NAME`. Un monto nuevo en TriciCoin usa uno de ellos, nunca `` `${n} TC` `` a mano.
- **Solo cambia el texto.** Los identificadores (`tricicoin`, `trc`, `*_trc`, `currency: 'TRC'` de la API) quedan como están.
- **Los textos legales conservan «créditos»** a propósito: definen TriciCoin como crédito de viaje prepago, no dinero (términos, privacidad y «¿Qué es TriciCoin?» de la web).
- **El guard** `packages/utils/src/__tests__/currencyName.test.ts` lee los textos es/en/pt de pasajero, conductor, web y comunes, y falla si vuelve «TC», «TRC» o «créditos de viaje»; además exige «TriciCoin» en la pestaña y el título de la billetera del conductor. Desde TG-120 también lee el panel admin: los JSON `admin` y el código de `apps/admin/src`, donde casi todos los textos siguen en `defaultValue`.
- **El guard también lee el código** de pasajero, conductor, web y `packages/ui`, sin comentarios ni pruebas: falla con una cantidad seguida de «TC» o «TRC» y con cualquier texto que iguale TriciCoin a un dólar. Los JSON solos no alcanzaban: «+10,000 TC» y «12,345 TRC» estaban escritos en las pantallas.
- **Sin plural (TG-120):** «TriciCoin» vale para uno o muchos («gana TriciCoin», «¿Qué es TriciCoin?»). El guard falla con «TriciCoins» en los JSON y en un texto entre comillas o JSX del código, panel incluido, también al lado de una expresión (`{amount} TriciCoins`); un identificador como `tricicoins` no cuenta.
- **Panel y recibo (TG-120):** los montos del panel pasan por los mismos formateadores (`/wallet/receipts` mostraba «13600.00 TC» al lado de «13,600 CUP»), y el ajuste de saldo del conductor muestra el saldo y la confirmación en TriciCoin («Nuevo saldo»). El PDF de recarga de `generate-recharge-receipt` dice «10,000 TriciCoin»: un cambio en ese texto llega a los usuarios solo con un redeploy de la función.
- **Unidades del panel (TG-470):** lo que entró o salió de una fila de `wallet_accounts` va con `formatTRC`, como el saldo: los movimientos de la ficha del pasajero y, en Auditoría, los movimientos vinculados, la parte de billetera de un viaje y el bono de aprobación pagado. También la lista y el volumen de Regalos y la ventana para enviar uno, el premio de Referidos, los bonos pagados de Rendimiento de códigos y el aviso al aprobar un conductor. En una `KpiCard`, «TriciCoin» va en `hint`, debajo del número: en `unit`, al lado, la tarjeta la corta. Tarifas, descuentos, espera, efectivo y los montos que se configuran en CUP siguen con `formatCUP`. `formatTriciCoin` no sirve para un movimiento: convierte un negativo en 0. El guard falla también con «créditos» como nombre de la billetera; quedan «Crédito» y «Débito» de un movimiento, «Crédito promocional» y «Crédito en la app».
- **1 TriciCoin = 1 CUP, también en el aviso de Wallet v2**, que decía «1 TriciCoin ≡ 1 USD» (texto corregido por decisión de Eduardo, 2026-12-09). La web muestra TriciCoin arriba y los dólares debajo; la billetera del pasajero, al revés. Por eso cada aviso (`web.json` y `WalletMigrationBanner`) describe su propia tarjeta: si una cambia de orden, cambia su texto. `WalletMigrationBanner` recibe en `card` qué muestra la tarjeta (`usd` o `tricicoin`): la versión web de Expo y una billetera migrada con 0 centavos muestran TriciCoin.
- **El título de la billetera del conductor sale de `wallet.balance_title`**, no de `wallet.title`, que quedó sin uso (se borra con TG-120). La etiqueta sobre el saldo (`wallet.balance_label`, sin entrada en los JSON) dice «Saldo TriciCoin».
- **Cada pantalla que nombra la moneda tiene su prueba de pantalla** (`src/screens/__tests__/currencyName.screen.test.tsx` en pasajero, conductor y web).
- **Pendiente:** la moneda dibujada (`assets/coins/tricoin-*.png` de las dos apps y `apps/web/public/images/coins/`) todavía dice «TRC», y las notas para la revisión de Apple y la ficha de la tienda (`apps/client/store-metadata/`) nombran «Créditos de viaje».
