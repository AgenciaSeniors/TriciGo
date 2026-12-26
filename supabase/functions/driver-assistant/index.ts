// ============================================================
// driver-assistant (TG-38)
//
// Answers a question of a driver, as one of the four characters of La Piquera, or of a passenger
// (audience: 'rider'), as one of La Parada or as nobody in particular. Each app has its pack: what the model can
// read, say and offer (driver.ts, rider/pack.ts).
//
//   1. Session: verify_jwt, and auth.getUser() here. The account is always the caller's.
//   2. assistant_begin_turn (00801, 00874; service key): the switch, the daily limit, the monthly cap
//      of that app and one question at a time. It reserves the worst-case cost before anything is asked.
//   3. runTurn (engine.ts): the model reads the caller's own account, with the caller's session, and
//      chooses sentences of ours. The figures are drawn by code. It writes nothing.
//   4. assistant_finish_turn: the answer and the real cost. A driver only reads what was stored.
//
// With the service key instead of a session it answers one thing: whether a question would be answered.
// The database asks it every ten minutes (check_assistant_provider), and no screen offers the assistant
// until it says yes: before that yes it also asks the model for one word. A no is a 503, so
// check_cron_http_failures tells the team.
//
// Answers 200 with a `status` the app knows how to draw: ok, busy, daily_limit, unavailable (it can be
// tried again) and off: it will say the same to everybody until somebody in the team looks at it, or
// until next month, so the app closes it.
// 400, 401 and 403 are for a caller that is not one of the two apps.
//
// Nothing that the person or the model wrote goes to the logs.
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey, isServiceKeyToken } from '../_shared/service-key.ts';
import { DRIVER } from './driver.ts';
import { runTurn } from './engine.ts';
import { MODELS, ONE_WORD_MICRO_USD, oneWord, readiness, RESERVE_MICRO_USD, scaleway } from './provider.ts';
import { RIDER } from './rider/pack.ts';
import { CHARACTERS, RIDER_CHARACTERS, LOCALES, type AccountTool, type Audience, type Character, type Locale, type PastTurn, type PublishedQuestion, type Voice } from './types.ts';

/** Of Supabase: what is handed to it goes on after the answer. */
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

const MAX_BODY_BYTES = 8 * 1024;
const MAX_QUESTION = 500;
/** For the whole request. The app waits 30 s, and the lease of the turn is 60 s (00801). */
const DEADLINE_MS = 25_000;
const DATABASE_MS = 5_000;

const PACKS = { driver: DRIVER, rider: RIDER };
/** Each app reads its own: the balance of a driver is not the one of the passenger app. */
const ACCOUNT_FUNCTIONS: Record<Audience, Partial<Record<AccountTool, string>>> = {
  driver: {
    mi_aprobacion: 'assistant_my_approval',
    mi_saldo: 'assistant_my_balance',
    mis_viajes_y_ofertas: 'assistant_my_trips',
    mi_reputacion: 'assistant_my_reputation',
  },
  rider: { mis_viajes: 'assistant_my_rides', mi_saldo: 'assistant_my_wallet' },
};

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').filter(Boolean);
function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

interface Question {
  audience: Audience;
  character: Voice;
  locale: Locale;
  text: string;
  conversationId: string | null;
  clientMessageId: string;
}
interface Begun {
  status: string;
  limit?: number;
  turnId?: string;
  conversationId?: string;
  remaining?: number;
  model?: string;
  answer?: unknown;
  /** With one that already ended: whether another question would be turned away. */
  closed?: boolean;
  history?: PastTurn[];
  approved?: boolean;
  faqs?: PublishedQuestion[];
}

/** For the answer after which the app closes: the next question would be turned away. */
const last = (closed: boolean | undefined) => (closed ? { closed: true } : null);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (value: unknown): string | null => (typeof value === 'string' && UUID.test(value) ? value : null);

async function readQuestion(req: Request): Promise<Question | null> {
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return null;
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null) return null;
  // Control characters have no place in a question; line breaks do.
  // deno-lint-ignore no-control-regex
  const text = typeof body.text === 'string' ? body.text.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').trim() : '';
  const clientMessageId = uuid(body.client_message_id);
  const conversationId = body.conversation_id == null ? null : uuid(body.conversation_id);
  // The driver app of before 00874 does not say which one it is.
  const audience = body.audience === undefined ? 'driver' : body.audience;
  if (audience !== 'driver' && audience !== 'rider') return null;
  if ((audience === 'driver' && !CHARACTERS.includes(body.character as Character)) || !LOCALES.includes(body.locale as Locale)) return null;
  if (!text || text.length > MAX_QUESTION || !clientMessageId || (body.conversation_id != null && !conversationId)) return null;
  // A passenger who chose nobody, or an app that knows somebody else, is answered by the app itself.
  const character = audience === 'driver' ? (body.character as Character) : RIDER_CHARACTERS.find((one) => one === body.character) ?? 'tricigo';
  return { audience, character, locale: body.locale as Locale, text, conversationId, clientMessageId };
}

Deno.serve(async (req: Request) => {
  const startedAt = Date.now();
  const timeLeft = () => DEADLINE_MS - (Date.now() - startedAt);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: getCorsHeaders(req) });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const authorization = req.headers.get('Authorization') ?? '';
  const token = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
  if (!token) return json({ error: 'unauthorized' }, 401);
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const key = Deno.env.get('SCALEWAY_API_KEY') ?? '';
  const session = { autoRefreshToken: false, persistSession: false };
  const service = createClient(url, getServiceKey(), { auth: session });
  // The error's code and nothing else: its message can quote the arguments.
  const rpc = async <T>(client: typeof service, name: string, args: Record<string, unknown> = {}): Promise<T | null> => {
    const { data, error } = await client.rpc(name, args).abortSignal(AbortSignal.timeout(DATABASE_MS));
    if (error) console.error(`[driver-assistant] ${name} failed: ${error.code || 'no answer'}`);
    return error ? null : (data as T);
  };
  /** null: it works. Anything else closes every door of the assistant. A check says which refusal it
   *  looks at and whether something was answered; a question that was turned away says neither. */
  const report = (problem: string | null, refusals: number | null = null, answered = false) =>
    rpc<boolean>(service, 'assistant_set_provider', { p_problem: problem, p_reserve_micro_usd: RESERVE_MICRO_USD, p_refusals: refusals, p_answered: answered });

  if (isServiceKeyToken(token)) {
    const asked: { model?: unknown; ask?: unknown; refusals?: unknown } | null = await req.json().catch(() => null);
    const model = typeof asked?.model === 'string' ? asked.model : '';
    let state = await readiness(key, model, DATABASE_MS);
    const answered = state === 'ready' && asked?.ask === true;
    if (answered) {
      // This one is paid. Without money for it, it stays closed: no question could be asked either.
      const paid = await rpc<boolean>(service, 'assistant_reserve', { p_micro_usd: ONE_WORD_MICRO_USD });
      state = paid ? await oneWord(key, model, DATABASE_MS) : null;
    }
    if (state === null) return json({ provider: 'unknown' }, 503);
    const stored = await report(state === 'ready' ? null : state, Number.isSafeInteger(asked?.refusals) ? (asked!.refusals as number) : -1, answered);
    if (state !== 'ready') console.error(`[driver-assistant] the provider would not answer: ${state}`);
    return json({ provider: state }, state === 'ready' && stored ? 200 : 503);
  }

  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
    auth: session,
    global: {
      headers: { Authorization: `Bearer ${token}` },
      // getUser takes no signal of its own: without this one, GoTrue could keep the driver waiting.
      fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(DATABASE_MS) }),
    },
  });
  const { data: auth, error: authError } = await caller.auth.getUser(token);
  if (!auth?.user) {
    // GoTrue that does not answer is not a session that ended.
    if (authError && (!authError.status || authError.status >= 500)) return json({ status: 'unavailable' });
    return json({ error: 'unauthorized' }, 401);
  }

  const question = await readQuestion(req);
  if (!question) return json({ error: 'invalid_request' }, 400);

  if (!key) {
    console.error('[driver-assistant] SCALEWAY_API_KEY is not set');
    await report('no_key');
    return json({ status: 'off' });
  }

  const begun = await rpc<Begun>(service, 'assistant_begin_turn', {
    p_user_id: auth.user.id, p_client_message_id: question.clientMessageId, p_character: question.character, p_locale: question.locale,
    p_question: question.text, p_conversation_id: question.conversationId, p_reserve_micro_usd: RESERVE_MICRO_USD,
    ...(question.audience === 'rider' ? { p_audience: 'rider' } : null),
  });
  switch (begun?.status) {
    case 'ok': break;
    case 'replay': return json({ status: 'ok', turnId: begun.turnId, conversationId: begun.conversationId, remaining: null, answer: begun.answer, ...last(begun.closed) });
    case 'not_driver': case 'not_rider': return json({ error: begun.status }, 403);
    case 'busy': return json({ status: 'busy' });
    case 'daily_limit': return json({ status: 'daily_limit', limit: begun.limit });
    case 'off': case 'month_cap': case 'provider': return json({ status: 'off' });
    // One that already ended without an answer, or the database did not answer.
    default: return json({ status: begun?.closed ? 'off' : 'unavailable' });
  }

  const answering = (async (): Promise<Response> => {
    const model = begun.model ?? '';
    let result: Awaited<ReturnType<typeof runTurn>> | null = null;
    if (MODELS[model]) {
      try {
        result = await runTurn(
          {
            character: question.character, locale: question.locale, question: question.text, model,
            approved: begun.approved === true, faqs: begun.faqs ?? [], history: begun.history ?? [],
          },
          { complete: scaleway(key, model), readAccount: async (tool) => rpc(caller, ACCOUNT_FUNCTIONS[question.audience][tool] ?? ''), timeLeft },
          PACKS[question.audience],
        );
      } catch (error) {
        console.error(`[driver-assistant] turn failed: ${error instanceof Error ? error.name : 'unknown'}`);
      }
      if (result?.keyRefused) await report('refused');
    } else {
      console.error('[driver-assistant] driver_assistant_model is not in the list of models');
      await report('no_model');
    }

    const finish = () => rpc<{ status: string; closed?: boolean }>(service, 'assistant_finish_turn', {
      p_turn_id: begun.turnId, p_outcome: result?.outcome ?? (MODELS[model] ? 'internal' : 'unknown_model'), p_answer: result?.answer ?? null,
      p_used_tools: result?.usedTools ?? [], p_model: model, p_input_tokens: result?.inputTokens ?? 0,
      p_output_tokens: result?.outputTokens ?? 0,
      // Nobody knows what a turn that broke has spent: what was reserved for it.
      p_cost_micro_usd: result ? result.costMicroUsd : MODELS[model] ? RESERVE_MICRO_USD : 0,
    });
    const finished = (await finish()) ?? (await finish());
    if (!result?.answer || finished?.status !== 'ok') {
      console.warn(`[driver-assistant] unavailable: ${result?.outcome ?? 'internal'}${finished?.status === 'ok' ? '' : ', not stored'}`);
      if (result?.keyRefused || !MODELS[model] || finished?.closed) return json({ status: 'off' });
      // Nobody knows whether this one was stored. busy: the app asks with the same id, which brings it if it was.
      return json({ status: result?.answer && !finished ? 'busy' : 'unavailable' });
    }
    // The last one: there is no money left for another, or the key was turned away (somebody in danger is answered all the same).
    return json({ status: 'ok', turnId: begun.turnId, conversationId: begun.conversationId, remaining: begun.remaining ?? null, answer: result.answer, ...last(result.keyRefused || finished.closed) });
  })();
  // Who asked may be gone by now: a turn that is not closed keeps the money that was reserved for it.
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime?.waitUntil(answering);
  return await answering;
});
