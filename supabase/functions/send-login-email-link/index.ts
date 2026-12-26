// ============================================================
// TriciGo — send-login-email-link
//
// Segunda puerta de entrada, para cuando el SMS no llega.
//
// CONTEXTO (incidente 2026-08-15). La ruta de D7 hacia ETECSA dejó de entregar
// durante 15 h 16 min: los códigos salían perfectos y no llegaba ninguno. Seis
// personas quedaron fuera, y los conductores no tenían NINGUNA alternativa —
// medido el 2026-08-16: 90 conductores y 260 pasajeros creados por teléfono
// tienen cero identidades sociales vinculadas. El botón de Google existe en la
// pantalla de login, pero entrar por ahí les crearía una cuenta NUEVA en vez de
// recuperar la suya, porque su identidad de auth cuelga del teléfono.
//
// Esta función manda un enlace de acceso al correo de la cuenta cuando su dueño
// ya probó que es suyo: lo confirmó desde su perfil (authService.addBackupEmail →
// add-email-with-verification) o entró con esa misma dirección con Google o Apple.
// El enlace abre la app por deep link y deja la sesión puesta, sin pasar por SMS.
//
// POR QUÉ NO signInWithOtp() DEL CLIENTE
// Ese camino manda el correo por el servicio interno de Supabase, que en este
// proyecto NO tiene SMTP propio configurado y trae un tope de envíos muy bajo —
// inservible para 90 conductores. Acá se genera el enlace con
// admin.generateLink() y se manda por nuestra infraestructura (send-email →
// Resend), igual que request-password-reset y add-email-with-verification.
//
// POR QUÉ ENLACE Y NO CONTRASEÑA
// verify-otp mintea una contraseña determinística por usuario (PR #782) y la
// reescribe cuando no coincide. Cualquier contraseña propia quedaría pisada en
// silencio en el próximo login por SMS. El enlace no toca ese mecanismo.
//
// ANTI-ENUMERACIÓN: responde siempre { success: true }, exista o no la cuenta, y
// contesta antes de buscarla: el trabajo sigue después de la respuesta, así que
// tampoco el tiempo dice nada. Quien pruebe correos ajenos no aprende nada.
//
// verify_jwt = false: la llama gente que justamente NO puede iniciar sesión.
// El control es el rate limit + que el enlace viaje SOLO al correo registrado.
// ============================================================

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit } from '../_shared/rate-limiter.ts';
import { qpSafeUrl } from '../_shared/qp-safe-url.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { fetchMailableEmail } from '../_shared/mailable-emails.ts';
import { loginLinkHtml, loginLinkSubject } from '../_shared/email-templates/login_link.ts';

// Supabase Edge Runtime: keeps the worker alive for background work after the response.
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').filter(Boolean);
const PUBLIC_BASE_URL = Deno.env.get('PUBLIC_TRACKING_BASE_URL') ?? 'https://tricigo.com';

// El destino NO se acepta crudo del cliente: un redirectTo libre convierte este
// endpoint en un ladrón de sesiones (el enlace lleva tokens en el fragmento).
// El cliente manda un identificador de app y acá se resuelve. Cada valor ya está
// en las Redirect URLs de Supabase Auth porque el login con Google los usa.
const REDIRECTS: Record<string, string> = {
  driver: 'tricigo-driver://auth/callback',
  client: 'tricigo://auth/callback',
  web: `${PUBLIC_BASE_URL}/auth/callback`,
};

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

/**
 * El id de la cuenta a la que se le puede mandar el enlace para `email` (en minúsculas), o null.
 *
 * El enlace da acceso a la cuenta, así que hacen falta las dos cosas:
 *
 * 1. QUE SEA EL CORREO CON EL QUE ESA CUENTA ENTRA. generateLink busca por auth.users.email, no
 *    por public.users: se parte de ahí, con la dirección exacta (nunca un patrón). GoTrue la
 *    guarda en minúsculas y sin repetir.
 * 2. QUE SU DUEÑO LO HAYA PROBADO (auditoría PR #960). Sin esto, un typo al escribir el correo en
 *    el perfil le daba acceso a la cuenta al dueño real de esa casilla. La regla es la de todos
 *    los correos (mailable_user_emails, 00635): lo confirmó con nuestro enlace, o es la misma
 *    dirección de una identidad de Google o Apple que el proveedor verificó. Quien controla esa
 *    identidad ya puede entrar con ella, así que el enlace no le abre nada nuevo a nadie. No
 *    sirve el email_confirmed_at de GoTrue: la Estrategia B de verify-otp puede marcarlo sin
 *    click del buzón. Si la regla no contesta, no se manda nada.
 *    Hasta TG-3 solo contaba la confirmación con nuestro enlace: el 2026-12-24, 51 de los 132
 *    correos que lo habían pedido en 30 días estaban probados con Google o Apple y no recibieron
 *    nada.
 */
async function accountForLink(supaAdmin: SupabaseClient, email: string): Promise<string | null> {
  // Las cuentas creadas por teléfono entran con phone_<n>@tricigo.app: esa casilla no existe.
  if (email.endsWith('@tricigo.app')) return null;

  const { data: userId, error } = await supaAdmin.rpc('lookup_auth_user_by_contact', {
    p_email: email,
    p_phone: null,
  });
  if (error) {
    console.error('[send-login-email-link] account lookup failed:', error.message);
    return null;
  }
  if (typeof userId !== 'string') return null;

  const proven = await fetchMailableEmail(supaAdmin, userId);
  return proven?.toLowerCase() === email ? userId : null;
}

/** Manda el enlace si hay una cuenta que pueda recibirlo. Lo que pase queda solo en el log. */
async function mailLoginLink(email: string, redirectTo: string): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = getServiceKey();
  const supaAdmin: SupabaseClient = createClient(supabaseUrl, serviceRoleKey);

  const userId = await accountForLink(supaAdmin, email);
  if (!userId) return;

  const { data: profile } = await supaAdmin
    .from('users').select('full_name').eq('id', userId).maybeSingle();

  const { data: linkData, error: linkErr } = await supaAdmin.auth.admin.generateLink({
    type: 'magiclink',
    email,
    options: { redirectTo },
  });
  if (linkErr || !linkData?.properties?.action_link) {
    console.error('[send-login-email-link] generateLink failed:', linkErr?.message);
    return;
  }
  // La cuenta pudo cambiar de correo entre la búsqueda y el enlace.
  if (linkData.user?.id !== userId) {
    console.error('[send-login-email-link] the link opens another account, not sent');
    return;
  }

  // Nuestro canal (Resend), no el interno de Supabase: es el que aguanta volumen. El HTML va
  // armado, por el camino de resolveTemplate() que acepta HTML: así un cambio de este correo no
  // pide redesplegar send-email.
  const res = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${serviceRoleKey}`,
      apikey: serviceRoleKey,
    },
    body: JSON.stringify({
      recipient_email: email,
      subject: loginLinkSubject,
      template: loginLinkHtml({
        full_name: profile?.full_name,
        // qpSafeUrl: el hashed_token de GoTrue es hex puro → `=f5…` se corrompe en la entrega
        // sin la armadura (QP-eater de Resend/SES, E2E 2026-08-18).
        login_link: qpSafeUrl(linkData.properties.action_link),
      }),
      data: {},
    }),
  });
  // Sin el correo ni el enlace: este log lo lee el equipo.
  if (!res.ok) console.error('[send-login-email-link] send-email answered', res.status);
}

Deno.serve(async (req) => {
  const cors = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });

  try {
    const { email, app } = (await req.json()) as { email?: string; app?: string };

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: 'invalid_email' }, 400);
    }
    // Own keys only: REDIRECTS is a plain object, so REDIRECTS['__proto__'],
    // ['constructor'] or ['toString'] are inherited values that would pass a
    // truthiness check and reach GoTrue as a non-URL redirect.
    const redirectTo = typeof app === 'string' && Object.hasOwn(REDIRECTS, app) ? REDIRECTS[app] : null;
    if (!redirectTo) return json({ error: 'invalid_app' }, 400);

    const normalized = email.trim().toLowerCase();

    // Tope por conexión: sin él, alguien con una lista de correos hace que noreply@ le
    // escriba a todos. Alto a propósito: muchos teléfonos salen por la misma IP de ETECSA,
    // y la hora más cargada hasta el 2026-12-24 tuvo 25 correos entre todas las conexiones.
    const clientIP = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    const rlIp = await rateLimit(`login-email-link-ip:${clientIP}`, 60, 3600_000);
    if (!rlIp.allowed) {
      return json({ error: 'rate_limited', retry_after_ms: rlIp.retryAfterMs }, 429);
    }

    // Tope por correo: el enlace da acceso a la cuenta, así que un atacante no
    // debe poder inundar la casilla de la víctima ni sondear a ciegas.
    const rl = await rateLimit(`login-email-link:${normalized}`, 3, 3600_000);
    if (!rl.allowed) {
      return json({ error: 'rate_limited', retry_after_ms: rl.retryAfterMs }, 429);
    }

    const work = mailLoginLink(normalized, redirectTo).catch((err) => {
      console.error('[send-login-email-link] error:', err);
    });
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(work);
    else await work;

    // Respuesta idéntica exista o no la cuenta (anti-enumeración).
    return json({ success: true }, 200);
  } catch (err) {
    console.error('[send-login-email-link] error:', err);
    // Genérico también acá: un 500 distinguible sería otro oráculo.
    return json({ success: true }, 200);
  }
});
