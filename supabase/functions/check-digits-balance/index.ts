// ============================================================
// TriciGo — check-digits-balance Edge Function (TG-37).
//
// Avisa cuando el saldo prepago de Digits Cloud está por acabarse.
//
// POR QUÉ IMPORTA
// Desde el 2026-12-06 los códigos de entrada a los +536 salen primero por Digits Cloud: D7 los
// acepta y nunca los entrega (TG-37). Sin saldo, Digits rechaza el envío, _shared/sms.ts pasa al
// siguiente proveedor y el código sale por D7, que no llega. Los +536 se quedan sin poder entrar
// por teléfono, sin SOS y sin avisos de viaje, y ningún otro vigilante lo ve: D7 aceptó.
//
// Desde el 2026-12-25 es el primero para todos los números: el correo lo lee de platform_config.sms_routes
// (_shared/sms.ts) y dice a quién deja sin SMS según la ruta.
//
// QUÉ HACE (cada 30 min, cron de 00730)
//   • lee el saldo con _shared/digits-balance.ts (GET /api/Account/Balance, spendableCredit);
//   • tres niveles con las funciones de _shared/sms-balance.ts: ok, low (≤ sms_digits_balance_alert_usd)
//     y empty (≤ sms_digits_balance_empty_usd). Sin proyección: a $0,01 por código no hay gasto
//     que proyectar todavía;
//   • avisa a business_notification_email cuando empeora, al recuperarse y como recordatorio (cada
//     sms_balance_realert_hours en 'low' y sms_balance_urgent_realert_hours en 'empty', los
//     mismos ajustes que D7). La lectura anterior (sms_digits_balance_usd) cuenta como muestra
//     para detectar una recarga parcial: después de 'empty', una recarga a 'low' pasa a ser la
//     base sin correo, y una nueva caída a 'empty' vuelve a avisar.
//
// Es una función aparte de check-sms-balance a propósito: una falla de Digits no frena el
// vigilante de D7, y check_cron_http_failures nombra cuál falla. Sin las claves de Digits
// responde 503; si no puede leer el saldo, 502 y el error en sms_digits_balance_error. Los dos
// llegan a check_cron_http_failures.
//
// verify_jwt = true: la invoca pg_cron con la clave de servicio, como check-sms-balance.
// Plan: docs/superpowers/plans/2026-12-09-sms-digits-watch-tg37.md
// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey, isServiceKeyToken } from '../_shared/service-key.ts';
import { fetchDigitsBalance } from '../_shared/digits-balance.ts';
import { DEFAULT_CHAIN, parseSmsRoutes, resolveSmsChain, SMS_PROVIDERS, SMS_ROUTES_KEY, type SmsRoutes } from '../_shared/sms.ts';
import { ALL_NUMBERS, numbersOn } from '../_shared/sms-reach.ts';
import {
  assessBalance,
  decideBalanceAlert,
  isBalanceLevel,
  isTopUp,
  type AlertKind,
  type BalanceLevel,
  type BalanceSample,
} from '../_shared/sms-balance.ts';

const DEFAULT_ALERT_USD = 3;
const DEFAULT_EMPTY_USD = 0.2;

/** Lee un valor de platform_config tolerando el jsonb string-entrecomillado. */
function cfgVal(rows: Array<{ key: string; value: unknown }>, key: string): string | null {
  const raw = rows.find((r) => r.key === key)?.value;
  if (raw == null) return null;
  if (typeof raw === 'string') return raw.startsWith('"') ? JSON.parse(raw) : raw;
  return String(raw);
}

/** Número positivo de platform_config, o el valor por defecto. */
function cfgNum(rows: Array<{ key: string; value: unknown }>, key: string, fallback: number): number {
  const n = Number.parseFloat(cfgVal(rows, key) ?? '');
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function row(label: string, value: string, last = false): string {
  const border = last ? '' : 'border-bottom:1px solid #eee;';
  return `<tr><td style="padding:6px;${border}"><b>${label}</b></td>`
    + `<td style="padding:6px;${border}text-align:right">${value}</td></tr>`;
}

/** What D7 accepts and never delivers (TG-37): for these numbers it is not another provider. */
const D7_CANNOT = 'los +536';

/** Who is left without SMS when Digits has no balance. */
function withoutDigits(routes: SmsRoutes | null): string {
  // Without a table that can be read, the email of 00730: it was written for them.
  if (!routes) return D7_CANNOT;
  const reach: SmsRoutes = { ...routes, '+536': resolveSmsChain(routes, '+536') };
  for (const key of Object.keys(reach)) if (key.startsWith('+536')) reach[key] = reach[key].filter((p) => p !== 'd7');
  return numbersOn(reach, 'digits', 'only');
}

function buildDigitsEmail(
  kind: AlertKind,
  level: BalanceLevel,
  balance: number,
  thresholdUsd: number,
  nowIso: string,
  /** platform_config.sms_routes as the sender reads it (null: D7 sends everything). */
  routes: SmsRoutes | null,
): { subject: string; html: string } {
  const open = '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">';
  const foot = '<p style="color:#777;font-size:12px">Vigilante automático del saldo de Digits Cloud (check-digits-balance, 00730). '
    + 'Umbrales en platform_config: sms_digits_balance_alert_usd y sms_digits_balance_empty_usd. No respondas.</p>'
    + '</body></html>';
  const money = `$${balance.toFixed(2)}`;

  if (kind === 'recovery') {
    return {
      subject: '[TriciGo] Saldo de Digits recuperado',
      html: open
        + '<h2 style="color:#059669;border-bottom:2px solid #059669;padding-bottom:8px">Saldo de Digits recuperado</h2>'
        + `<p>El saldo de Digits Cloud está por encima del umbral otra vez. Saldo actual: <b>${esc(money)}</b>.</p>`
        + foot,
    };
  }

  const again = kind === 'reminder' ? 'SIGUE: ' : '';
  const table = '<table style="width:100%;border-collapse:collapse;margin:16px 0">'
    + row('Saldo actual', esc(money))
    + row('Umbral de aviso', esc(`$${thresholdUsd}`))
    + row('Fecha (UTC)', esc(nowIso), true)
    + '</table>';
  const what = '<p><b>Qué hacer:</b> recargar en <code>portal.totp.digits-cloud.com</code> (Saldo y recargas). '
    + 'A $0,01 por SMS a Cuba, cada $1 rinde unos 100 códigos.</p>';

  const first = numbersOn(routes, 'digits', 'first');
  const only = withoutDigits(routes);
  const main = first.startsWith(ALL_NUMBERS);
  const unused = routes !== null && ![DEFAULT_CHAIN, ...Object.values(routes)].some((chain) => chain.includes('digits'));
  // Not the first one, and only the +536 depend on it: the email of 00730, below.
  if (main || only !== D7_CANNOT) {
    const sends = first === ALL_NUMBERS
      ? 'Digits manda <b>todos</b> los SMS.'
      : first === '' ? 'Digits es la reserva de los SMS.' : `Digits manda primero los SMS de <b>${first}</b>.`;
    const after = only === ''
      ? 'salen por D7: <b>nadie se queda sin SMS por esto</b>, pero si D7 falla no hay otro proveedor.</p>'
      : only === ALL_NUMBERS
      ? 'no hay otro proveedor: <b>nadie puede entrar por teléfono</b>, ni salen el SOS ni los avisos de viaje.</p>'
      : only === D7_CANNOT
        ? 'salen por D7, la reserva, que no llega a los <b>+536</b>: <b>nadie con un +536 puede entrar por teléfono</b>, ni le llegan '
          + 'el SOS ni los avisos de viaje, y los demás dependen del saldo de D7.</p>'
        : `<b>${only}</b> no tienen otro proveedor que les llegue: <b>no pueden entrar por teléfono</b>, ni les llegan `
          + 'el SOS ni los avisos de viaje. Los demás dependen del saldo de D7.</p>';
    const then = unused
      ? 'Con las rutas de hoy (<code>platform_config.sms_routes</code>) Digits no manda ningún SMS: <b>nadie se queda sin SMS por esto</b>.</p>'
      : `${sends} Sin saldo los rechaza, y ${after}`;
    const role = main ? ', el proveedor principal de los SMS,' : '';
    const left = main ? '' : unused ? ': hoy no manda ningún SMS' : only === '' ? ': los SMS siguen saliendo por D7' : `: sin SMS para ${only}`;
    const empty = level === 'empty';
    const color = empty ? '#dc2626' : '#d97706';
    return {
      subject: empty
        ? `[TriciGo] ${again}Digits${role} se quedó sin saldo (${money})${left}`
        : `[TriciGo] ${again}Saldo de Digits bajo (${money})${main ? ': es el proveedor principal de los SMS' : left}`,
      html: open
        + `<h2 style="color:${color};border-bottom:2px solid ${color};padding-bottom:8px">${empty ? 'Digits sin saldo' : 'Saldo de Digits bajo'}</h2>`
        + `<p>${empty ? 'El saldo de Digits Cloud está prácticamente en cero.' : `El saldo de Digits Cloud bajó de <b>$${esc(thresholdUsd)}</b>.`} ${then}`
        + table + what + foot,
    };
  }

  const why = 'Digits manda los códigos de entrada a los números <b>+536</b>, a los que D7 no llega. Sin saldo, '
    + 'Digits rechaza los envíos y el código sale por D7, que no se lo entrega a nadie: ';

  if (level === 'empty') {
    return {
      subject: `[TriciGo] ${again}Digits se quedó sin saldo (${money}): los +536 no reciben el código`,
      html: open
        + '<h2 style="color:#dc2626;border-bottom:2px solid #dc2626;padding-bottom:8px">Digits sin saldo</h2>'
        + `<p>El saldo de Digits Cloud está prácticamente en cero. ${why}<b>nadie con un +536 puede entrar por `
        + 'teléfono</b>, y tampoco le llegan el SOS ni los avisos de viaje.</p>'
        + table + what + foot,
    };
  }
  return {
    subject: kind === 'reminder'
      ? `[TriciGo] Saldo de Digits SIGUE bajo (${money}): recarga`
      : '[TriciGo] Saldo de Digits bajo: recarga antes de que los +536 dejen de recibir el código',
    html: open
      + '<h2 style="color:#d97706;border-bottom:2px solid #d97706;padding-bottom:8px">Saldo de Digits bajo</h2>'
      + `<p>El saldo de Digits Cloud bajó de <b>$${esc(thresholdUsd)}</b>. ${why}cuando llegue a cero, `
      + '<b>nadie con un +536 podrá entrar por teléfono</b>.</p>'
      + table + what + foot,
  };
}

Deno.serve(async (req) => {
  // Cron-only (00730 sends the service key as apikey). verify_jwt only proves the caller has SOME
  // session, so without this any user could read the balance and rewrite the snapshot.
  if (!isServiceKeyToken(req.headers.get('apikey') ?? '')) {
    return json({ error: 'Forbidden: check-digits-balance is internal-only' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = getServiceKey();
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const { data: cfgData, error: cfgError } = await supabase
    .from('platform_config')
    .select('key, value')
    .in('key', [
      'sms_digits_balance_alert_usd',
      'sms_digits_balance_empty_usd',
      'sms_digits_balance_usd',
      'sms_digits_balance_at',
      'sms_digits_balance_status',
      'sms_digits_balance_alerted_at',
      'sms_digits_balance_alerted_status',
      'sms_balance_realert_hours',
      'sms_balance_urgent_realert_hours',
      'business_notification_email',
      SMS_ROUTES_KEY,
    ]);
  if (cfgError) {
    // Sin la configuración no hay umbrales, estado previo, último aviso ni destinatarios: decidir
    // con los valores por defecto escribiría un estado y una base de aviso falsos (y se perdería
    // un aviso de recuperación). Nada se escribe; el no-2xx lo ve check_cron_http_failures.
    console.error('[check-digits-balance] platform_config read failed:', cfgError.code, cfgError.message);
    return json({ ok: false, error: 'config_unavailable' }, 502);
  }
  const rows = (cfgData ?? []) as Array<{ key: string; value: unknown }>;

  const thresholdUsd = cfgNum(rows, 'sms_digits_balance_alert_usd', DEFAULT_ALERT_USD);
  const emptyUsd = cfgNum(rows, 'sms_digits_balance_empty_usd', DEFAULT_EMPTY_USD);
  const realertHours = cfgNum(rows, 'sms_balance_realert_hours', 24);
  const urgentRealertHours = cfgNum(rows, 'sms_balance_urgent_realert_hours', 2);
  const prevStatus = cfgVal(rows, 'sms_digits_balance_status') ?? 'unknown';
  // Who sends the codes: the same table and the same rules as the sender (an unreadable one means D7).
  const routes = parseSmsRoutes(rows.find((r) => r.key === SMS_ROUTES_KEY)?.value, Object.keys(SMS_PROVIDERS))?.routes ?? null;

  // ── Consultar el saldo a Digits ──────────────────────────────────────────────
  const publicKey = Deno.env.get('DIGITS_PUBLIC_KEY');
  const secretKey = Deno.env.get('DIGITS_SECRET_KEY');
  if (!publicKey || !secretKey) {
    console.error('[check-digits-balance] DIGITS_PUBLIC_KEY / DIGITS_SECRET_KEY not configured');
    // Sin claves no se puede afirmar nada del saldo: el estado previo queda intacto, y el no-2xx
    // lo hace visible en check_cron_http_failures. Es la misma causa que frena cada envío.
    return json({ ok: false, error: 'digits_not_configured' }, 503);
  }

  const { balance, error: fetchError } = await fetchDigitsBalance(publicKey, secretKey);
  if (balance === null) {
    console.error('[check-digits-balance] balance fetch failed:', fetchError);
    await supabase.from('platform_config').upsert(
      [{ key: 'sms_digits_balance_error', value: `${nowIso} · ${fetchError}` }],
      { onConflict: 'key' },
    );
    // Estado previo intacto a propósito: no saber el saldo no es "saldo bajo".
    return json({ ok: false, error: 'balance_unavailable', detail: fetchError }, 502);
  }

  // La lectura anterior es la única muestra: sirve para ver una recarga (isTopUp). Sin
  // proyección de gasto (assessBalance sin muestras): los niveles son ok, low y empty.
  const prevUsd = Number.parseFloat(cfgVal(rows, 'sms_digits_balance_usd') ?? '');
  const prevAtMs = Date.parse(cfgVal(rows, 'sms_digits_balance_at') ?? '');
  const previous: BalanceSample[] = Number.isFinite(prevUsd) && Number.isFinite(prevAtMs)
    ? [{ takenAtMs: prevAtMs, balanceUsd: prevUsd }]
    : [];
  const assessment = assessBalance({ balanceUsd: balance, nowMs, samples: [], thresholdUsd, emptyUsd, runwayAlertHours: 0 });
  const status = assessment.level;
  const detail = `saldo ${balance.toFixed(2)} USD · aviso por debajo de ${thresholdUsd} USD`;

  const persistErrors: string[] = [];
  const { error: stateError } = await supabase.from('platform_config').upsert(
    [
      { key: 'sms_digits_balance_usd', value: balance },
      { key: 'sms_digits_balance_at', value: nowIso },
      { key: 'sms_digits_balance_status', value: status },
      { key: 'sms_digits_balance_detail', value: detail },
      { key: 'sms_digits_balance_error', value: '' },
    ],
    { onConflict: 'key' },
  );
  if (stateError) {
    console.error('[check-digits-balance] state write failed:', stateError.code, stateError.message);
    persistErrors.push(`state: ${stateError.code ?? ''} ${stateError.message}`);
  }

  // ── Avisar cuando empeora, al recuperarse y como recordatorio ─────────────────
  const lastAlertMs = Date.parse(cfgVal(rows, 'sms_digits_balance_alerted_at') ?? '');
  const alertedStatus = cfgVal(rows, 'sms_digits_balance_alerted_status');
  // Lo último que se le dijo al equipo. Sin registro, no se le dijo nada: este vigilante no tiene
  // filas de antes de existir, y el estado previo no lo reemplaza (es el de una corrida cuyos
  // correos pudieron fallar todos, y una "recuperación" anunciaría el fin de un aviso que nadie
  // recibió). decideBalanceAlert solo cae al estado previo cuando no recibe un nivel.
  const told = isBalanceLevel(alertedStatus) ? alertedStatus : 'ok';
  const { kind, baseline, restartReminders } = decideBalanceAlert({
    level: status,
    prevStatus,
    alertedStatus: told,
    lastAlertMs,
    nowMs,
    realertHours,
    urgentRealertHours,
    toppedUp: isTopUp(previous, nowMs, balance),
  });

  let emailsSent = 0;
  if (kind) {
    const to = cfgVal(rows, 'business_notification_email') ?? '';
    const recipients = to.split(',').map((s) => s.trim()).filter((s) => s.includes('@'));

    if (!recipients.length) {
      console.log('[check-digits-balance] no business_notification_email — skip alert');
    } else {
      const { subject, html } = buildDigitsEmail(kind, status, balance, thresholdUsd, nowIso, routes);
      for (const rcpt of recipients) {
        try {
          const r = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${serviceRoleKey}`,
              apikey: serviceRoleKey,
            },
            body: JSON.stringify({
              recipient_email: rcpt,
              subject,
              // HTML crudo: send-email lo acepta por el legacy path de resolveTemplate().
              template: html,
              data: {},
            }),
          });
          if (r.ok) emailsSent += 1;
          else console.error('[check-digits-balance] send-email failed', r.status, await r.text());
        } catch (err) {
          console.error('[check-digits-balance] send-email threw', (err as Error).message);
        }
      }
    }
  }

  // Solo se estampa si algún correo SALIÓ: si send-email falla, el próximo chequeo reintenta.
  if (emailsSent > 0) {
    const { error: stampError } = await supabase.from('platform_config').upsert(
      [
        { key: 'sms_digits_balance_alerted_at', value: nowIso },
        { key: 'sms_digits_balance_alerted_status', value: status },
      ],
      { onConflict: 'key' },
    );
    if (stampError) {
      console.error('[check-digits-balance] alert stamp write failed:', stampError.code, stampError.message);
      persistErrors.push(`stamp: ${stampError.code ?? ''} ${stampError.message}`);
    }
  } else if (!kind && baseline !== alertedStatus) {
    // Una recarga movió la base (decideBalanceAlert), o la clave todavía no existe. Después de
    // una recarga los recordatorios cuentan desde ahora.
    const { error: baselineError } = await supabase.from('platform_config').upsert(
      [
        { key: 'sms_digits_balance_alerted_status', value: baseline },
        ...(restartReminders ? [{ key: 'sms_digits_balance_alerted_at', value: nowIso }] : []),
      ],
      { onConflict: 'key' },
    );
    if (baselineError) persistErrors.push(`baseline: ${baselineError.code ?? ''} ${baselineError.message}`);
  }

  console.log('[check-digits-balance]', JSON.stringify({
    balance, threshold: thresholdUsd, status, prev: prevStatus, alert: kind, emails_sent: emailsSent,
  }));

  return json({
    ok: persistErrors.length === 0,
    ...(persistErrors.length ? { error: 'persist_failed', detail: persistErrors } : {}),
    balance,
    threshold_usd: thresholdUsd,
    status,
    prev: prevStatus,
    transitioned: status !== prevStatus,
    alert: kind,
    reminder: kind === 'reminder',
    emails_sent: emailsSent,
  }, persistErrors.length ? 502 : 200);
});
