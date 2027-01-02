// ============================================================
// TriciGo — check-sms-balance Edge Function.
//
// Avisa cuando el saldo prepago de D7 está por acabarse, ANTES de que alguien
// quede sin poder iniciar sesión.
//
// CONTEXTO (incidente 2026-08-06 → 2026-08-07)
// El saldo de D7 se agotó a las 15:34 UTC del 06-ago y el SMS quedó muerto 31 h.
// D7 gatea TODO el login por teléfono (send-sms-otp), el vínculo de teléfono
// (link-phone), el link de viaje a contactos de confianza (send-sms), las campañas
// (send-bulk-sms) y el SOS de emergencia (broadcast-emergency). 11 personas quedaron
// fuera: 3 conductores aprobados y 8 registros nuevos que nunca pudieron completarse.
//
// SEGUNDO CORTE (2026-11-25, TG-29 / 00710)
// Un pico de altas gastó $24 en menos de 3 h y D7 se quedó sin saldo de 21:02 a 02:35
// UTC. Esta función miraba el saldo cada 6 h y ya estaba en 'low', así que la caída a
// cero no mandó nada nuevo: el recordatorio se repetía solo cada 24 h. Desde 00710:
//   • corre cada 30 min y guarda una muestra por corrida en public.sms_balance_samples;
//   • proyecta con el gasto de la última hora (_shared/sms-balance.ts);
//   • tiene cuatro niveles, ok < low < short (se acaba en menos de
//     sms_balance_runway_alert_hours) < empty (≤ sms_balance_empty_usd), y avisa cada
//     vez que el nivel empeora respecto del último correo que salió.
// El primer acuse insufficient_credit avisa además por su lado (process-sms-dlr →
// alert_sms_insufficient_credit), sin esperar a esta corrida.
//
// POR QUÉ UNA EF Y NO SQL (a diferencia de 00503/00556)
// El D7_API_TOKEN vive como secret de Edge Function, no en la base, así que la
// consulta del saldo tiene que correr acá. El caso "esta función se murió y nadie
// se entera" YA está cubierto: el cron la invoca vía public.cron_http_post, y
// check_cron_http_failures() (00506/00507) alerta si deja de devolver 2xx.
//
// Desde el 2026-12-25 los SMS salen primero por Digits Cloud y D7 es la reserva: el correo lo lee de
// platform_config.sms_routes (_shared/sms.ts) y dice a quién deja sin SMS: a todos, a nadie o a unos prefijos.
//
// El saldo se lee con _shared/d7-balance.ts (GET /messages/v1/balance de D7), que también usa
// process-sms-dlr antes de mandar el aviso de saldo agotado.
//
// verify_jwt = true: la invoca pg_cron con el service-role Bearer, igual que
// sync-weather y sync-exchange-rate.
// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey, isServiceKeyToken } from '../_shared/service-key.ts';
import { fetchD7Balance } from '../_shared/d7-balance.ts';
import { parseSmsRoutes, SMS_PROVIDERS, SMS_ROUTES_KEY } from '../_shared/sms.ts';
import { ALL_NUMBERS, numbersOn } from '../_shared/sms-reach.ts';
import {
  assessBalance,
  decideBalanceAlert,
  isTopUp,
  type AlertKind,
  type BalanceAssessment,
  type BalanceSample,
} from '../_shared/sms-balance.ts';

const DEFAULT_ALERT_USD = 20;
const DEFAULT_EMPTY_USD = 0.5;
const DEFAULT_RUNWAY_HOURS = 6;
const SAMPLE_KEEP_MS = 8 * 86_400_000;
const SAMPLE_READ_MS = 26 * 3_600_000;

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

/** Una línea para sms_balance_detail y el log. */
function describe(a: BalanceAssessment): string {
  const parts: string[] = [];
  parts.push(a.burnPerHour === null ? 'gasto por hora: sin muestra de hace 1 h' : `gasto ${a.burnPerHour.toFixed(2)} USD/h`);
  if (a.hoursLeft !== null) parts.push(`se acaba en ~${a.hoursLeft.toFixed(1)} h`);
  if (a.burnPerDay !== null) parts.push(`${a.burnPerDay.toFixed(2)} USD/día`);
  return parts.join(' · ');
}

function row(label: string, value: string, last = false): string {
  const border = last ? '' : 'border-bottom:1px solid #eee;';
  return `<tr><td style="padding:6px;${border}"><b>${label}</b></td>`
    + `<td style="padding:6px;${border}text-align:right">${value}</td></tr>`;
}

function buildEmail(
  kind: AlertKind,
  a: BalanceAssessment,
  balance: number,
  thresholdUsd: number,
  nowIso: string,
  /** The numbers that only D7 sends to, and the ones it sends first (numbersOn). '' when there are none. */
  only: string,
  first: string,
): { subject: string; html: string } {
  const open = '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">';
  const foot = '<p style="color:#777;font-size:12px">Vigilante automático del saldo de SMS (check-sms-balance, 00710). '
    + 'Umbrales en platform_config: sms_balance_alert_usd, sms_balance_empty_usd, sms_balance_runway_alert_hours. No respondas.</p>'
    + '</body></html>';
  const money = `$${balance.toFixed(2)}`;

  if (kind === 'recovery') {
    return {
      subject: '[TriciGo] Saldo de SMS recuperado',
      html: open
        + '<h2 style="color:#059669;border-bottom:2px solid #059669;padding-bottom:8px">Saldo de SMS recuperado</h2>'
        // The last email may have been 'short' (fast spending with money above the threshold),
        // so this says what is true in every case: above the threshold and not running out soon.
        + `<p>El saldo de D7 está bien otra vez: por encima del umbral y sin un gasto que lo agote pronto. Saldo actual: <b>${esc(money)}</b>.</p>`
        + foot,
    };
  }

  // Without its balance nobody gets an SMS. Otherwise somebody still does.
  const everybody = only === ALL_NUMBERS;
  const again = kind === 'reminder' ? 'SIGUE: ' : '';
  const table = '<table style="width:100%;border-collapse:collapse;margin:16px 0">'
    + row('Saldo actual', esc(money))
    + row('Umbral de aviso', esc(`$${thresholdUsd}`))
    + (a.burnPerHour !== null ? row('Gasto de la última hora', esc(`${a.burnPerHour.toFixed(2)} USD/h`)) : '')
    + (a.hoursLeft !== null ? row('Se acaba en', esc(`~${a.hoursLeft.toFixed(1)} h`)) : '')
    + (a.daysLeft !== null && a.burnPerDay !== null ? row('Autonomía al ritmo del día', esc(`~${a.daysLeft} días (${a.burnPerDay.toFixed(2)} USD/día)`)) : '')
    + row('Fecha (UTC)', esc(nowIso), true)
    + '</table>';
  const what = '<p><b>Qué hacer:</b> recargar en <code>app.d7networks.com</code>. A ~$0.07 por SMS a Cuba, '
    + 'cada $10 rinden ~140 códigos.'
    + (!everybody ? '' : ' Con la recarga automática de D7 activada, esto deja de depender de que alguien mire el correo.')
    + '</p>';

  if (!everybody) {
    const who = first === ''
      ? 'Los SMS salen primero por <b>Digits Cloud</b> y D7 es la reserva'
      : first === ALL_NUMBERS
        ? 'D7 manda primero todos los SMS y <b>Digits Cloud</b> es la reserva'
        : `D7 manda primero los SMS de <b>${first}</b> y <b>Digits Cloud</b> los demás`;
    const then = (only === ''
      ? `${who}: sin su saldo la gente sigue entrando, pero si Digits falla no queda nadie que entregue los <b>códigos de entrada</b>, `
        + 'el <b>SOS</b> ni el link de viaje a contactos de confianza.'
      : `Sin su saldo, <b>${only}</b> no reciben <b>ningún SMS</b>, porque no tienen otro proveedor: ni el <b>código de entrada</b>, ni el `
        + '<b>SOS</b>, ni el link de viaje a contactos de confianza. Los demás siguen entrando por <b>Digits Cloud</b>.') + '</p>';
    // The reserve of everybody, or the one some numbers depend on.
    const role = first === '' && only === '' ? ', la reserva de los SMS,' : '';
    const left = only === '' ? '' : `: sin SMS para ${only}`;
    const hours = a.hoursLeft !== null ? `~${a.hoursLeft.toFixed(1)} h` : 'pocas horas';
    const [subject, title, text] = a.level === 'empty'
      ? [`${again}D7${role} se quedó sin saldo (${money})${left}`, `D7${role} sin saldo`,
        'El saldo de D7 está prácticamente en cero: acepta los envíos pero no los entrega.']
      : a.level === 'short'
        ? [`${again}El saldo de D7${role} se acaba en ${hours}${left}`, 'El saldo de D7 se acaba pronto',
          `Al gasto de la última hora, el saldo de D7 llega a cero en <b>${esc(hours)}</b>. Si D7 gasta tanto, mira también si Digits está fallando.`]
        : [`${again}Saldo de D7 bajo (${money})${role === '' ? left : ': es la reserva de los SMS'}`, 'Saldo de D7 bajo',
          `El saldo de D7 bajó de <b>$${esc(thresholdUsd)}</b>.`];
    return {
      subject: `[TriciGo] ${subject}`,
      html: open
        + `<h2 style="color:${only === '' ? '#d97706' : '#dc2626'};border-bottom:2px solid ${only === '' ? '#d97706' : '#dc2626'};padding-bottom:8px">${title}</h2>`
        + `<p>${text} ${then}` + table + what + foot,
    };
  }

  if (a.level === 'empty') {
    return {
      subject: `[TriciGo] ${again}D7 se quedó sin saldo (${money}): los códigos de entrada no llegan`,
      html: open
        + '<h2 style="color:#dc2626;border-bottom:2px solid #dc2626;padding-bottom:8px">D7 sin saldo</h2>'
        + '<p>El saldo de D7 está prácticamente en cero. D7 sigue <b>aceptando</b> los envíos pero no los '
        + 'entrega: <b>nadie puede iniciar sesión por teléfono</b>, y tampoco salen el <b>SOS</b> ni el link de '
        + 'viaje a contactos de confianza.</p>'
        + table + what + foot,
    };
  }
  if (a.level === 'short') {
    const hours = a.hoursLeft !== null ? `~${a.hoursLeft.toFixed(1)} h` : 'pocas horas';
    return {
      subject: `[TriciGo] ${again}El saldo de SMS se acaba en ${hours} al ritmo de la última hora`,
      html: open
        + '<h2 style="color:#dc2626;border-bottom:2px solid #dc2626;padding-bottom:8px">El saldo de SMS se acaba pronto</h2>'
        + `<p>Al gasto de la última hora, el saldo de D7 llega a cero en <b>${esc(hours)}</b>. Cuando llegue, `
        + 'dejan de salir los códigos de verificación y <b>nadie podrá iniciar sesión</b>.</p>'
        + table + what + foot,
    };
  }
  return {
    subject: kind === 'reminder'
      ? `[TriciGo] Saldo de SMS SIGUE bajo (${money}): recarga D7`
      : '[TriciGo] Saldo de SMS bajo: recarga D7 antes de que nadie pueda entrar',
    html: open
      + '<h2 style="color:#d97706;border-bottom:2px solid #d97706;padding-bottom:8px">Saldo de SMS bajo</h2>'
      + `<p>El saldo de D7 bajó de <b>$${esc(thresholdUsd)}</b>. Cuando llegue a cero, `
      + 'dejan de salir los códigos de verificación y <b>nadie podrá iniciar sesión</b> '
      + '(conductores ni pasajeros), además del <b>SOS de emergencia</b> y el link de viaje '
      + 'a contactos de confianza.</p>'
      + table + what + foot,
  };
}

Deno.serve(async (req) => {
  // Cron-only (00557 sends the service key as apikey). verify_jwt only proves
  // the caller has SOME session, so without this any user could read the D7
  // balance and rewrite the sms_balance_* snapshot the runway alert depends on.
  if (!isServiceKeyToken(req.headers.get('apikey') ?? '')) {
    return json({ error: 'Forbidden: check-sms-balance is internal-only' }, 401);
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
      'sms_balance_alert_usd',
      'sms_balance_empty_usd',
      'sms_balance_runway_alert_hours',
      'sms_balance_status',
      'sms_balance_alerted_at',
      'sms_balance_alerted_status',
      'sms_balance_realert_hours',
      'sms_balance_urgent_realert_hours',
      'business_notification_email',
      SMS_ROUTES_KEY,
    ]);
  if (cfgError) {
    // Sin la configuración no hay umbrales, estado previo, último aviso ni destinatarios: decidir
    // con los valores por defecto escribiría un estado y una base de aviso falsos (y se perdería
    // un aviso de recuperación). Nada se escribe; el no-2xx lo ve check_cron_http_failures.
    console.error('[check-sms-balance] platform_config read failed:', cfgError.code, cfgError.message);
    return json({ ok: false, error: 'config_unavailable' }, 502);
  }
  const rows = (cfgData ?? []) as Array<{ key: string; value: unknown }>;

  const thresholdUsd = cfgNum(rows, 'sms_balance_alert_usd', DEFAULT_ALERT_USD);
  const emptyUsd = cfgNum(rows, 'sms_balance_empty_usd', DEFAULT_EMPTY_USD);
  const runwayAlertHours = cfgNum(rows, 'sms_balance_runway_alert_hours', DEFAULT_RUNWAY_HOURS);
  const realertHours = cfgNum(rows, 'sms_balance_realert_hours', 24);
  const urgentRealertHours = cfgNum(rows, 'sms_balance_urgent_realert_hours', 2);
  const prevStatus = cfgVal(rows, 'sms_balance_status') ?? 'unknown';
  // Who sends the codes: the same table and the same rules as the sender (an unreadable one means D7).
  const routes = parseSmsRoutes(rows.find((r) => r.key === SMS_ROUTES_KEY)?.value, Object.keys(SMS_PROVIDERS))?.routes ?? null;

  // ── Consultar el saldo a D7 ───────────────────────────────────────────────
  const token = Deno.env.get('D7_API_TOKEN');
  if (!token) {
    console.error('[check-sms-balance] D7_API_TOKEN not configured');
    // Config rota: NO tocamos el estado previo (no podemos afirmar nada del saldo)
    // y devolvemos no-2xx para que el watchdog de crons lo haga visible.
    return json({ ok: false, error: 'd7_not_configured' }, 503);
  }

  // Un 401 acá es token revocado/rotado — la MISMA causa que dejaría el envío muerto, así
  // que sale por el canal de fallos del cron (502 abajo).
  const { balance, error: fetchError } = await fetchD7Balance(token);

  if (balance === null) {
    console.error('[check-sms-balance] balance fetch failed:', fetchError);
    await supabase.from('platform_config').upsert(
      [{ key: 'sms_balance_error', value: `${nowIso} · ${fetchError}` }],
      { onConflict: 'key' },
    );
    // Estado previo intacto a propósito: no saber el saldo no es "saldo bajo".
    return json({ ok: false, error: 'balance_unavailable', detail: fetchError }, 502);
  }

  // ── Muestras: el gasto se mide contra ellas, no contra la lectura anterior ──
  // Lo que no se pudo leer o escribir termina en un 502 al final, después de avisar: así
  // check_cron_http_failures ve que la proyección dejó de funcionar o que el sello no quedó
  // (sin sello, el aviso se repetiría en cada corrida).
  const persistErrors: string[] = [];
  let samples: BalanceSample[] = [];
  const { data: sampleRows, error: sampleReadError } = await supabase
    .from('sms_balance_samples')
    .select('taken_at, balance_usd')
    .gte('taken_at', new Date(nowMs - SAMPLE_READ_MS).toISOString())
    .order('taken_at', { ascending: true });
  if (sampleReadError) {
    // Sin la tabla (00710 sin aplicar) se sigue con el saldo solo: niveles low/empty sí, runway no.
    console.error('[check-sms-balance] samples read failed:', sampleReadError.code, sampleReadError.message);
    persistErrors.push(`samples_read: ${sampleReadError.code ?? ''} ${sampleReadError.message}`);
  } else {
    samples = ((sampleRows ?? []) as Array<{ taken_at: string; balance_usd: number | string }>)
      .map((r) => ({ takenAtMs: Date.parse(r.taken_at), balanceUsd: Number(r.balance_usd) }));
  }

  const assessment = assessBalance({ balanceUsd: balance, nowMs, samples, thresholdUsd, emptyUsd, runwayAlertHours });
  const status = assessment.level;
  const detail = describe(assessment);

  const { error: sampleWriteError } = await supabase
    .from('sms_balance_samples')
    .insert({ taken_at: nowIso, balance_usd: balance });
  if (sampleWriteError) {
    console.error('[check-sms-balance] sample insert failed:', sampleWriteError.code, sampleWriteError.message);
    persistErrors.push(`sample_insert: ${sampleWriteError.code ?? ''} ${sampleWriteError.message}`);
  } else {
    const { error: pruneError } = await supabase
      .from('sms_balance_samples')
      .delete()
      .lt('taken_at', new Date(nowMs - SAMPLE_KEEP_MS).toISOString());
    if (pruneError) {
      console.error('[check-sms-balance] sample prune failed:', pruneError.message);
      persistErrors.push(`sample_prune: ${pruneError.message}`);
    }
  }

  const { error: stateError } = await supabase.from('platform_config').upsert(
    [
      { key: 'sms_balance_usd', value: balance },
      { key: 'sms_balance_at', value: nowIso },
      { key: 'sms_balance_status', value: status },
      { key: 'sms_balance_detail', value: detail },
      { key: 'sms_balance_error', value: '' },
    ],
    { onConflict: 'key' },
  );
  if (stateError) {
    console.error('[check-sms-balance] state write failed:', stateError.code, stateError.message);
    persistErrors.push(`state: ${stateError.code ?? ''} ${stateError.message}`);
  }

  // ── Avisar cuando empeora, al recuperarse y como recordatorio ───────────────
  // El recordatorio de 'low' sigue cada sms_balance_realert_hours (24): el 2026-08-15 el
  // saldo llevaba días en 'low' y nadie lo tenía presente. 'short' y 'empty' se repiten
  // cada sms_balance_urgent_realert_hours (2).
  const lastAlertMs = Date.parse(cfgVal(rows, 'sms_balance_alerted_at') ?? '');
  const alertedStatus = cfgVal(rows, 'sms_balance_alerted_status');
  const { kind, baseline, restartReminders } = decideBalanceAlert({
    level: status,
    prevStatus,
    alertedStatus,
    lastAlertMs,
    nowMs,
    realertHours,
    urgentRealertHours,
    toppedUp: isTopUp(samples, nowMs, balance),
  });

  let emailsSent = 0;
  if (kind) {
    const to = cfgVal(rows, 'business_notification_email') ?? '';
    const recipients = to.split(',').map((s) => s.trim()).filter((s) => s.includes('@'));

    if (!recipients.length) {
      console.log('[check-sms-balance] no business_notification_email — skip alert');
    } else {
      const { subject, html } = buildEmail(kind, assessment, balance, thresholdUsd, nowIso, numbersOn(routes, 'd7', 'only'), numbersOn(routes, 'd7', 'first'));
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
              // HTML crudo: send-email lo acepta por el legacy path de
              // resolveTemplate(). El guardrail solo rechaza slugs pelados.
              template: html,
              data: {},
            }),
          });
          if (r.ok) emailsSent += 1;
          else console.error('[check-sms-balance] send-email failed', r.status, await r.text());
        } catch (err) {
          console.error('[check-sms-balance] send-email threw', (err as Error).message);
        }
      }
    }
  }

  // Solo se estampa si algún correo SALIÓ: si send-email falla, el próximo chequeo
  // reintenta en vez de callarse por un envío que nadie recibió.
  if (emailsSent > 0) {
    const { error: stampError } = await supabase.from('platform_config').upsert(
      [
        { key: 'sms_balance_alerted_at', value: nowIso },
        { key: 'sms_balance_alerted_status', value: status },
      ],
      { onConflict: 'key' },
    );
    if (stampError) {
      console.error('[check-sms-balance] alert stamp write failed:', stampError.code, stampError.message);
      persistErrors.push(`stamp: ${stampError.code ?? ''} ${stampError.message}`);
    }
  } else if (!kind && baseline !== alertedStatus) {
    // A top-up moved the baseline (see decideBalanceAlert), or the key is still missing. After a
    // top-up the reminders count from now.
    const { error: baselineError } = await supabase.from('platform_config').upsert(
      [
        { key: 'sms_balance_alerted_status', value: baseline },
        ...(restartReminders ? [{ key: 'sms_balance_alerted_at', value: nowIso }] : []),
      ],
      { onConflict: 'key' },
    );
    if (baselineError) persistErrors.push(`baseline: ${baselineError.code ?? ''} ${baselineError.message}`);
  }

  console.log('[check-sms-balance]', JSON.stringify({
    balance, threshold: thresholdUsd, status, prev: prevStatus, alert: kind,
    burn_per_hour: assessment.burnPerHour, hours_left: assessment.hoursLeft,
    days_left: assessment.daysLeft, samples: samples.length, emails_sent: emailsSent,
  }));

  return json({
    ok: persistErrors.length === 0,
    ...(persistErrors.length ? { error: 'persist_failed', detail: persistErrors } : {}),
    balance,
    threshold_usd: thresholdUsd,
    status,
    prev: prevStatus,
    burn_per_hour: assessment.burnPerHour,
    hours_left: assessment.hoursLeft,
    burn_per_day: assessment.burnPerDay,
    days_left: assessment.daysLeft,
    transitioned: status !== prevStatus,
    alert: kind,
    reminder: kind === 'reminder',
    emails_sent: emailsSent,
  }, persistErrors.length ? 502 : 200);
});
