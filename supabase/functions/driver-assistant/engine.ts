// One turn: from the driver's question to an answer that can be shown. The model reads (the account,
// a guide) and answers with `responder`; code draws the figures, checks the words and turns the
// action into a card. It writes nothing anywhere: index.ts stores the result.
import { clean, explain, refuse, type ReadData } from './check.ts';
import { readAccount, type Reading } from './facts.ts';
import { GUIDES, type Guide } from './guides.ts';
import { systemPrompt, TOOLS } from './prompt.ts';
import { costMicroUsd, MAX_CALLS, MAX_INPUT_CHARS, MAX_OUTPUT_TOKENS, MODELS, ProviderError, type ChatMessage, type Complete, type Completion } from './provider.ts';
import { ACCOUNT_TOOLS, type AccountTool, type Action, type Answer, type Character, type Fact, type Locale, type Mood, type PastTurn, type PublishedQuestion, type Source } from './types.ts';

const MAX_FACTS = 4;
const MAX_GUIDES = 2;
/** What the functions can bring to the conversation: the four readings, two guides and one correction. */
const ROOM_FOR_READING = 14_000;
/** Of published questions, in the order of the panel: some fifty like the first twelve. */
const MAX_FAQ_CHARS = 18_000;
/** With less than this left, a call would not come back in time. */
const MIN_CALL_MS = 1500;

export interface TurnInput {
  character: Character;
  locale: Locale;
  question: string;
  model: string;
  faqs: readonly PublishedQuestion[];
  history: readonly PastTurn[];
}
export interface TurnDeps {
  complete: Complete;
  /** Reads with the driver's own session. It may throw: the assistant then says it cannot see it. */
  readAccount: (tool: AccountTool) => Promise<unknown>;
  /** Milliseconds left of the whole request. */
  timeLeft: () => number;
}
export interface TurnResult {
  /** null when the turn failed. */
  answer: Answer | null;
  /** ok, fallback (the check refused what the model wrote) or why it failed. */
  outcome: string;
  usedTools: AccountTool[];
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
}

const FALLBACK: Record<Locale, string> = {
  es: 'Prefiero no darte un dato equivocado. Una persona del equipo te lo puede aclarar.',
  en: "I'd rather not give you wrong information. Somebody on the team can clear it up for you.",
  pt: 'Prefiro não te dar uma informação errada. Uma pessoa da equipe pode esclarecer para você.',
};

/** Only the unmistakable: in danger, the official safety guide is always under the answer. */
const DANGER = /(?<!\p{L})(?:en peligro|me (?:asaltaron|robaron|atacaron|golpearon|amenaz\p{L}+|est[aá]n siguiendo)|asalto|accidente|choqu[eé]|armad[oa]|in danger|robbed|attacked|threaten\p{L}*|accident|em perigo|assalt\p{L}+|fui roubad[oa]|acidente|amea[cç]\p{L}+)(?!\p{L})/iu;
const SAFETY_GUIDE = 'seguridad/ayuda';

const parse = (json: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value === 'string') return parse(value);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const isAccountTool = (name: string): name is AccountTool => (ACCOUNT_TOOLS as readonly string[]).includes(name);
const size = (messages: ChatMessage[]): number =>
  messages.reduce((total, message) => total + message.content.length + ('toolCalls' in message ? JSON.stringify(message.toolCalls ?? []).length : 0), 0) + JSON.stringify(TOOLS).length;

/** The first ones that fit. The panel has no limit of questions, and a request does. */
function thatFit(faqs: readonly PublishedQuestion[]): PublishedQuestion[] {
  let room = MAX_FAQ_CHARS;
  return faqs.filter((faq) => (room -= faq.topic.length + faq.question.length + faq.answer.length + 5) >= 0);
}

export async function runTurn(input: TurnInput, deps: TurnDeps): Promise<TurnResult> {
  const { locale } = input;
  const faqs = thatFit(input.faqs);
  const model = MODELS[input.model];
  const readings = new Map<AccountTool, Reading | null>();
  const data: ReadData = {};
  const guides = new Map<string, Guide>();
  const used = { calls: 0, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };
  const result = (answer: Answer | null, outcome: string): TurnResult => ({ answer, outcome, usedTools: [...readings.keys()], ...used });
  if (!model) return result(null, 'unknown_model');

  const spend = (inputTokens: number, outputTokens: number): void => {
    used.inputTokens += inputTokens;
    used.outputTokens += outputTokens;
    used.costMicroUsd += costMicroUsd(model, inputTokens, outputTokens);
  };

  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt({ ...input, faqs, guides: GUIDES }) }];
  const same = input.history.filter((turn) => turn.sameConversation);
  const past: ChatMessage[] = same.flatMap((turn) => [
    { role: 'user', content: turn.question },
    { role: 'assistant', content: turn.facts.length ? `${turn.text}\n(La app mostró: ${turn.facts.join(', ')})` : turn.text },
  ]);
  const question: ChatMessage = { role: 'user', content: input.question };
  // The oldest turns are the first to go.
  while (past.length && size([...messages, ...past, question]) > MAX_INPUT_CHARS - ROOM_FOR_READING) past.splice(0, 2);
  messages.push(...past, question);

  let refused = 0;
  let failures = 0;
  while (used.calls < MAX_CALLS) {
    const left = deps.timeLeft();
    if (left < MIN_CALL_MS) return refused ? result(fallback(), 'fallback') : result(null, 'timeout');
    const last = refused > 0 || used.calls === MAX_CALLS - 1;
    used.calls += 1;
    let completion: Completion;
    try {
      completion = await deps.complete({ messages, tools: TOOLS, force: last ? 'responder' : undefined, timeoutMs: left });
    } catch (error) {
      // Only an error of theirs says that nothing was written. Any other may be billed: the dearest one.
      if (!(error instanceof ProviderError && error.code === 'http')) spend(Math.ceil(size(messages) / 3), MAX_OUTPUT_TOKENS);
      if (error instanceof ProviderError && error.retryable && failures === 0) {
        failures += 1;
        continue;
      }
      return result(null, error instanceof ProviderError ? `provider_${error.code}` : 'provider_error');
    }
    spend(completion.inputTokens, completion.outputTokens);

    const reads = completion.toolCalls.filter((call) => isAccountTool(call.name) || call.name === 'leer_guia');
    if (reads.length && !last) {
      // An answer that came with the readings was written without them: it is not used.
      messages.push({ role: 'assistant', content: completion.content, toolCalls: completion.toolCalls });
      const contents = await Promise.all(completion.toolCalls.map((call) => read(call.name, call.arguments)));
      completion.toolCalls.forEach((call, index) => messages.push({ role: 'tool', toolCallId: call.id, content: contents[index] }));
      continue;
    }

    const call = completion.toolCalls.find((item) => item.name === 'responder');
    const args = call ? parse(call.arguments) : { texto: completion.content };
    const text = clean(typeof args.texto === 'string' ? args.texto : '');
    const refusal = refuse(text, locale, data);
    if (!refusal) return result(compose(text, args), 'ok');
    refused += 1;
    if (refused > 1) break;
    const why = `${explain(refusal)} Vuelve a llamar a responder.`;
    messages.push({ role: 'assistant', content: completion.content, toolCalls: completion.toolCalls });
    if (completion.toolCalls.length) completion.toolCalls.forEach((item) => messages.push({ role: 'tool', toolCallId: item.id, content: why }));
    else messages.push({ role: 'user', content: why });
  }
  return refused ? result(fallback(), 'fallback') : result(null, 'no_answer');

  // ---------------------------------------------------------------------------------------------
  async function read(name: string, rawArguments: string): Promise<string> {
    if (isAccountTool(name)) {
      if (!readings.has(name)) {
        readings.set(name, null);
        try {
          const value = await deps.readAccount(name);
          const reading = readAccount(name, value, locale);
          readings.set(name, reading);
          if (reading) data[name] = value as Record<string, unknown>;
        } catch { /* it cannot be read: said below */ }
      }
      const reading = readings.get(name);
      if (!reading) return JSON.stringify({ error: 'No se pudo leer. No supongas ningún dato: dilo y ofrece un ticket.' });
      return JSON.stringify({ datos: reading.facts.map((fact) => ({ id: fact.id, dice: `${fact.label}: ${fact.value}` })), conclusiones: reading.conclusions });
    }
    if (name === 'leer_guia') {
      const id = String(parse(rawArguments).id ?? '').trim();
      const guide = GUIDES.find((item) => item.id === id);
      if (!guide) return JSON.stringify({ error: 'Esa guía no existe. Usa un id de la lista GUÍAS.' });
      if (!guides.has(id) && guides.size >= MAX_GUIDES) return JSON.stringify({ error: 'Ya leíste dos guías: responde con lo que tienes.' });
      guides.set(id, guide);
      return JSON.stringify({ id, titulo: guide.title[locale], texto: guide.text[locale] });
    }
    return JSON.stringify({ error: name === 'responder' ? 'Espera a leer los datos y vuelve a llamar a responder.' : 'Esa función no existe.' });
  }

  function facts(ids: unknown): Fact[] {
    const all = [...readings.values()].flatMap((reading) => reading?.facts ?? []);
    const named = (Array.isArray(ids) ? ids : []).map((id) => all.find((fact) => fact.id.toLowerCase() === String(id).trim().toLowerCase()));
    const chosen = [...new Set(named.filter((fact): fact is Fact => fact !== undefined))];
    // It read the account and named nothing: the official data goes next to the words anyway.
    const main = [...readings.values()].flatMap((reading) => (reading ? reading.facts.filter((fact) => reading.main.includes(fact.id)) : []));
    return (chosen.length ? chosen : main).slice(0, MAX_FACTS);
  }

  function source(id: unknown): Source | null {
    const name = typeof id === 'string' ? id.replace(/^\[|\]$/g, '').trim() : '';
    const faq = faqs.find((item) => item.topic === name);
    if (faq) return { id: `faq/${faq.topic}`, title: faq.question, text: faq.answer };
    const guide = guides.get(name) ?? (guides.size === 1 ? [...guides.values()][0] : DANGER.test(input.question) ? GUIDES.find((item) => item.id === SAFETY_GUIDE) : undefined);
    return guide ? { id: `guia/${guide.id}`, title: guide.title[locale], text: guide.text[locale] } : null;
  }

  function action(name: unknown, trip: unknown): Action | null {
    switch (name) {
      case 'recargar': return { type: 'navigate', screen: 'recharge' };
      case 'documentos': return { type: 'navigate', screen: 'documents' };
      case 'vehiculos': return { type: 'navigate', screen: 'vehicles' };
      case 'conectarme': return { type: 'navigate', screen: 'connect' };
      case 'ticket': return { type: 'ticket' };
      case 'revision': {
        // Only what the server says can be requested, read in this turn.
        const approval = readings.get('mi_aprobacion');
        return approval?.conclusions.some((line) => line.startsWith('Puede pedir')) ? { type: 'review' } : null;
      }
      case 'problema_viaje': {
        const rides = readings.get('mis_viajes_y_ofertas')?.rides ?? {};
        const rideId = rides[typeof trip === 'string' && trip.trim() ? trip.trim().toUpperCase() : 'V1'];
        return rideId ? { type: 'incident', rideId } : { type: 'ticket' };
      }
      default: return null;
    }
  }

  /** From the facts and not from the model: nobody jokes about a suspension. */
  function mood(offered: Action | null): Mood {
    const approval = data.mi_aprobacion;
    const balance = data.mi_saldo;
    const reputation = data.mi_reputacion;
    const bad = ['rejected', 'suspended'].includes(String(approval?.status)) || Object.keys((approval?.rejected as object) ?? {}).length > 0
      || balance?.sufficient === false || balance?.frozen === true || Number(reputation?.pauseMinutesLeft) > 0
      || offered?.type === 'ticket' || offered?.type === 'incident' || DANGER.test(input.question);
    if (bad) return 'serious';
    return approval?.status === 'approved' || Number(reputation?.stars) >= 4.5 ? 'glad' : 'normal';
  }

  function compose(text: string, args: Record<string, unknown>): Answer {
    const offered = action(args.accion, args.viaje);
    let shown = facts(args.datos);
    if (offered?.type === 'incident') {
      // The card shows the trip that is reported, whatever the model named.
      const reading = readings.get('mis_viajes_y_ofertas');
      const trip = reading?.facts.find((fact) => reading.rides[fact.id] === offered.rideId);
      if (trip) shown = [trip, ...shown.filter((fact) => fact !== trip)].slice(0, MAX_FACTS);
    }
    return { text, mood: mood(offered), facts: shown, source: source(args.fuente), action: offered };
  }

  function fallback(): Answer {
    return { text: FALLBACK[locale], mood: 'normal', facts: facts([]), source: guides.size === 1 ? source('') : null, action: { type: 'ticket' } };
  }
}
