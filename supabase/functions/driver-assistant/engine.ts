// One turn: from the driver's question to an answer that can be shown. The model reads (the account,
// a guide) and answers with the ids of the sentences it chose, all of them ours (phrases.ts). What it
// writes is never shown. Code joins the sentences, draws the figures and turns the action into a card.
// It writes nothing anywhere: index.ts stores the result.
import { soundsLikeDanger } from './danger.ts';
import { readAccount, type Reading } from './facts.ts';
import { GUIDES, type Guide } from './guides.ts';
import { EMERGENCY_OUTSIDE, GREETINGS, GUIDES_OUTSIDE, isCondition, LIGHT, needsApproval, type Needs, numbered, OPENINGS, PHRASES, reachable, shown } from './phrases.ts';
import { answerOf, published, systemPrompt, TOOLS } from './prompt.ts';
import { costMicroUsd, MAX_CALLS, MAX_INPUT_CHARS, MAX_OUTPUT_TOKENS, MODELS, ProviderError, requestSize, RESERVE_MICRO_USD, weight, worstCost, type ChatMessage, type Complete, type Completion, type ToolCall } from './provider.ts';
import { ACCOUNT_TOOLS, type AccountTool, type Action, type Answer, type Character, type Fact, type Locale, type Mood, type PastTurn, type PublishedQuestion, type Source } from './types.ts';

/** The opening is one of them. */
const MAX_SENTENCES = 5;
/** A published answer has 900 characters at most: it fits whole after an opening. */
const MAX_TEXT = 1000;
const MAX_FACTS = 4;
const MAX_GUIDES = 2;
/** What the functions can bring to the conversation. */
const ROOM_FOR_READING = 16_000;
/** For the model's own words, which go back to it (MAX_OUTPUT_TOKENS), and for one correction. */
const ROOM_FOR_CORRECTION = 2_500;
/** Of published questions, in the order of the panel: some fifty like the first twelve. */
const MAX_FAQ_CHARS = 18_000;
/** With less than this left, a call would not come back in time. */
const MIN_CALL_MS = 1500;

export interface TurnInput {
  character: Character;
  locale: Locale;
  question: string;
  model: string;
  /** false while registering and when suspended: only the screens of the registration open. */
  approved: boolean;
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
  /** ok, fallback (it said that it does not know, chosen by the model or as the last resort) or why it failed. */
  outcome: string;
  /** The provider turned the key away: it will do the same with everybody. */
  keyRefused: boolean;
  usedTools: AccountTool[];
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
}

/** One of ours, and what goes with it. */
interface Sentence extends Needs {
  id: string;
  text: string;
  source?: Source;
  /** The text it comes from, also when that one is not shown whole: the model can name it. */
  from?: string;
  facts?: string[];
  /** "Si todavía no te aprobaron:", when what it says is only true then. */
  condition?: string;
}
const FALLBACK = ['no_se', 'equipo'];
const AGAIN = JSON.stringify({ nota: 'Ya lo leíste: está más arriba.' });
const UNREADABLE = JSON.stringify({ error: 'No se pudo leer. No supongas ningún dato: usa no_veo y ofrece un ticket.' });
/** The two sentences that say what to do in danger. With either, the guide and the serious face. */
const SAFETY = ['a_salvo', 'sos'];
const isSafety = ({ id }: { id: string }): boolean => SAFETY.includes(id);

const SAFETY_GUIDE = GUIDES.find((guide) => guide.id === 'seguridad/ayuda')!;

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
const size = (messages: ChatMessage[]): number => requestSize(messages, TOOLS);
/** The names in it. The model can write anything there, and what is not text names nothing. */
const list = (value: unknown): string[] => (Array.isArray(value) ? value : [value])
  .flatMap((item) => (typeof item === 'string' ? item.split(/[,;]/) : [])).map((item) => item.trim()).filter(Boolean);

/** The first ones that fit. The panel has no limit of questions, and a request does. */
function thatFit({ faqs, approved, locale }: TurnInput): PublishedQuestion[] {
  let room = MAX_FAQ_CHARS;
  return faqs.filter((faq) => (room -= weight(JSON.stringify(published(faq, approved, locale))) + 4) >= 0);
}

export async function runTurn(input: TurnInput, deps: TurnDeps): Promise<TurnResult> {
  const { character, locale, approved } = input;
  const faqs = thatFit(input);
  /** A guide, in the sentences that this driver can follow. */
  const stepsOf = (guide: Guide, prefix: string) => {
    const lines = numbered(prefix, guide.text[locale]);
    return approved ? lines : reachable(lines, locale);
  };
  const readable = approved ? GUIDES : GUIDES.filter((guide) => GUIDES_OUTSIDE.includes(guide.id));
  const model = MODELS[input.model];
  const readings = new Map<AccountTool, Reading | null>();
  const data: Partial<Record<AccountTool, Record<string, unknown>>> = {};
  const guides = new Map<string, Guide>();
  /** In danger, those two always go first. The model sees what this does not. */
  const danger = soundsLikeDanger(input.question);
  const used = { calls: 0, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };
  const result = (answer: Answer | null, outcome: string, keyRefused = false): TurnResult => ({ answer, outcome, keyRefused, usedTools: [...readings.keys()], ...used });
  if (!model) return result(null, 'unknown_model');

  // Everything that can be said in this turn. It grows with what the model reads.
  const sentences = new Map<string, Sentence>();
  const offer = (sentence: Sentence): void => { sentences.set(sentence.id.toLowerCase(), sentence); };
  for (const [id, by] of Object.entries(OPENINGS)) offer({ id, text: by[character][locale] });
  for (const [id, { text, outside, ...needs }] of Object.entries(PHRASES)) if (!needs.registering || !approved) offer({ id, text: ((!approved && outside) || text)[locale], ...needs });
  for (const faq of faqs) {
    const source = { id: `faq/${faq.topic}`, title: faq.question, text: faq.answer };
    publish(answerOf(faq, approved, locale), source);
  }
  function publish(lines: ReturnType<typeof numbered>, whole: Source): void {
    // The official text can be opened under the answer: not one that sends them where they cannot go.
    const source = approved || !needsApproval(whole.text, locale) ? whole : undefined;
    for (const [id, text, heading] of lines) offer({ id, text, source, from: whole.id, condition: heading && isCondition(heading) ? heading : undefined });
  }
  let said = 0;       // sentences about the account: C1, C2…

  const spend = (inputTokens: number, outputTokens: number): void => {
    used.inputTokens += inputTokens;
    used.outputTokens += outputTokens;
    used.costMicroUsd += costMicroUsd(model, inputTokens, outputTokens);
  };

  // The oldest turns are the first to go, and those of other days before the ones of this conversation.
  const history = [...input.history.filter((turn) => !turn.sameConversation), ...input.history.filter((turn) => turn.sameConversation)];
  const conversation = (): ChatMessage[] => [
    { role: 'system', content: systemPrompt({ ...input, history, faqs, guides: readable }) },
    ...history.filter((turn) => turn.sameConversation).flatMap((turn): ChatMessage[] => [
      { role: 'user', content: turn.question },
      { role: 'assistant', content: turn.facts.length ? `${turn.text}\n(La app mostró: ${turn.facts.join(', ')})` : turn.text },
    ]),
    { role: 'user', content: input.question },
  ];
  let messages = conversation();
  while (history.length && size(messages) > MAX_INPUT_CHARS - ROOM_FOR_READING - ROOM_FOR_CORRECTION) {
    history.shift();
    messages = conversation();
  }

  /** Nobody in danger is told that the assistant is out of order. */
  const failed = (why: string, keyRefused = false): TurnResult => (danger ? result(fallback(), 'fallback', keyRefused) : result(null, why, keyRefused));
  try {
    return await converse();
  } catch {
    // A mistake of ours after a call: it was paid all the same.
    return failed('internal');
  }

  // ---------------------------------------------------------------------------------------------
  async function converse(): Promise<TurnResult> {
    let refused = 0;
    let failures = 0;
    while (used.calls < MAX_CALLS) {
      const left = deps.timeLeft();
      if (left < MIN_CALL_MS) return refused ? result(fallback(), 'fallback') : failed('timeout');
      const asked = size(messages);
      // The money that was reserved covers requests of this size, and what is left of it has to cover this one.
      if (asked > MAX_INPUT_CHARS || used.costMicroUsd + worstCost(model, asked) > RESERVE_MICRO_USD) return result(fallback(), 'fallback');
      const last = refused > 0 || used.calls === MAX_CALLS - 1;
      used.calls += 1;
      let completion: Completion;
      try {
        completion = await deps.complete({ messages, tools: TOOLS, force: last ? 'responder' : undefined, timeoutMs: left });
      } catch (error) {
        // Only an error of theirs says that nothing was written. Any other may be billed: the dearest one.
        if (!(error instanceof ProviderError && error.code === 'http')) spend(asked, MAX_OUTPUT_TOKENS);
        if (error instanceof ProviderError && error.retryable && failures === 0) {
          failures += 1;
          continue;
        }
        return error instanceof ProviderError ? failed(`provider_${error.code}`, error.refusesKey) : failed('provider_error');
      }
      spend(completion.inputTokens, completion.outputTokens);

      // They go back to the model, and a call that was cut in the middle is not JSON: their server would refuse it.
      const calls = completion.toolCalls.map((call) => ({ ...call, arguments: JSON.stringify(parse(call.arguments)) }));
      if (!last && calls.some((call) => isAccountTool(call.name) || call.name === 'leer_guia')) {
        // An answer that came with the readings was chosen without them: it is not used.
        messages.push({ role: 'assistant', content: completion.content, toolCalls: calls });
        const contents = await Promise.all(calls.map(read));
        calls.forEach((call, index) => messages.push({ role: 'tool', toolCallId: call.id, content: contents[index] }));
        continue;
      }

      const args = parse(calls.find((call) => call.name === 'responder')?.arguments ?? '{}');
      const answer = compose(args);
      if (answer) return result(answer, answer.text.includes(PHRASES.no_se.text[locale]) ? 'fallback' : 'ok');
      refused += 1;
      if (refused > 1) break;
      const why = 'No elegiste ninguna frase que exista. Vuelve a llamar a responder y pon en "frases" de una a cuatro ids de las listas, tal como están escritos. Si ninguna contesta, usa no_se.';
      messages.push({ role: 'assistant', content: completion.content, toolCalls: calls });
      if (calls.length) calls.forEach((call) => messages.push({ role: 'tool', toolCallId: call.id, content: why }));
      else messages.push({ role: 'user', content: why });
    }
    return refused ? result(fallback(), 'fallback') : failed('no_answer');
  }

  async function read({ name, arguments: json }: ToolCall): Promise<string> {
    if (isAccountTool(name)) {
      if (readings.has(name)) return AGAIN;
      readings.set(name, null);
      try {
        const value = await deps.readAccount(name);
        const reading = readAccount(name, value, locale, approved);
        if (!reading) return UNREADABLE;
        readings.set(name, reading);
        data[name] = value as Record<string, unknown>;
        const frases = reading.says.filter((sentence) => approved || !needsApproval(sentence.text, locale)).map((sentence) => {
          const id = `C${++said}`;
          offer({ id, ...sentence });
          return `${id} ${sentence.text}`;
        });
        return JSON.stringify({ datos: reading.facts.map((fact) => ({ id: fact.id, dice: `${fact.label}: ${fact.value}` })), frases, notas: reading.notes });
      } catch {
        return UNREADABLE;
      }
    }
    if (name === 'leer_guia') {
      const { id } = parse(json);
      const guide = readable.find((item) => item.id === id);
      if (!guide) return JSON.stringify({ error: 'Esa guía no existe. Usa un id de la lista GUÍAS.' });
      if (guides.has(guide.id)) return AGAIN;
      if (guides.size >= MAX_GUIDES) return JSON.stringify({ error: 'Ya leíste dos guías: responde con lo que tienes.' });
      const lines = stepsOf(guide, `G${guides.size + 1}`);
      guides.set(guide.id, guide);
      const source = { id: `guia/${guide.id}`, title: guide.title[locale], text: guide.text[locale] };
      publish(lines, source);
      return JSON.stringify({ titulo: source.title, frases: lines.map(shown) });
    }
    return JSON.stringify({ error: name === 'responder' ? 'Espera a leer los datos y vuelve a llamar a responder.' : 'Esa función no existe.' });
  }

  function action(name: unknown, trip: unknown): Action | null {
    switch (name) {
      case 'recargar': return approved ? { type: 'navigate', screen: 'recharge' } : null;
      case 'documentos': return { type: 'navigate', screen: 'documents' };
      case 'vehiculos': return { type: 'navigate', screen: 'vehicles' };
      case 'conectarme': return approved ? { type: 'navigate', screen: 'connect' } : null;
      case 'ticket': return { type: 'ticket' };
      // Only what the server says can be requested, read in this turn.
      case 'revision': return readings.get('mi_aprobacion')?.canRequestReview ? { type: 'review' } : null;
      case 'problema_viaje': {
        const rides = readings.get('mis_viajes_y_ofertas')?.rides ?? {};
        const rideId = rides[typeof trip === 'string' && trip.trim() ? trip.trim().toUpperCase() : 'V1'];
        return rideId ? { type: 'incident', rideId } : { type: 'ticket' };
      }
      default: return null;
    }
  }

  /** From the facts and not from the model: nobody jokes about a suspension. */
  function mood(offered: Action | null, inDanger: boolean): Mood {
    const approval = data.mi_aprobacion;
    const balance = data.mi_saldo;
    const reputation = data.mi_reputacion;
    const bad = ['rejected', 'suspended'].includes(String(approval?.status)) || Object.keys((approval?.rejected as object) ?? {}).length > 0
      || (approval?.vehicle as { review?: unknown } | null | undefined)?.review === 'rejected'
      || balance?.sufficient === false || balance?.frozen === true || Number(reputation?.pauseMinutesLeft) > 0
      || offered?.type === 'ticket' || offered?.type === 'incident' || inDanger;
    if (bad) return 'serious';
    return approval?.status === 'approved' || Number(reputation?.stars) >= 4.5 ? 'glad' : 'normal';
  }

  /** The sentences that exist, once each. A model that names a question means its answer. */
  function find(ids: string[]): Sentence[] {
    return [...new Set(ids.flatMap((name) => {
      const id = (/[\p{L}\p{N}_]+(?:\.\d+)?/u.exec(name)?.[0] ?? '').toLowerCase();
      const one = sentences.get(id);
      return one ? [one] : [...sentences.values()].filter((sentence) => sentence.from === `faq/${id}`);
    }))];
  }

  /** null when the model chose nothing that says something. In danger, two of ours go first, whatever it chose. */
  function compose(args: Record<string, unknown>): Answer | null {
    const named = find([...(danger ? SAFETY : []), ...list(args.frases)]);
    const asked = action(args.accion, args.viaje);
    const inDanger = named.some(isSafety);
    const offered: Action | null = (inDanger || named.some((sentence) => sentence.person)) && (!asked || asked.type === 'navigate') ? { type: 'ticket' } : asked;
    const feeling = mood(offered, inDanger);
    const read = [...readings.values()].some((reading) => reading !== null);
    const unread = [...readings.values()].includes(null);
    const opening = named.find(({ id }) => id in OPENINGS && (inDanger ? id === 'lamento' : feeling !== 'serious' || !LIGHT.includes(id)));
    const rest = named.filter((sentence) => !(sentence.id in OPENINGS) && (!sentence.button || offered) && (!sentence.data || read) && (!sentence.unread || unread));
    // Two that follow each other under the same condition say it once.
    let under: string | undefined;
    let room = MAX_TEXT;
    const chosen = [...(opening ? [opening] : []), ...rest].slice(0, MAX_SENTENCES).map((sentence) => {
      const text = sentence.condition && sentence.condition !== under ? `${sentence.condition} ${sentence.text}` : sentence.text;
      under = sentence.condition;
      return { ...sentence, text };
    }).filter((sentence) => (room -= sentence.text.length + 1) >= 0);
    return rest.length || (opening && GREETINGS.includes(opening.id)) ? assemble(chosen, feeling, offered, list(args.datos)) : null;
  }

  function assemble(chosen: Sentence[], feeling: Mood, offered: Action | null, named: string[]): Answer {
    const read = [...readings.values()].filter((reading): reading is Reading => reading !== null);
    const all = read.flatMap((reading) => reading.facts);
    // The trip that is reported goes first, then what the sentences talk about, then what the model named.
    const trip = offered?.type === 'incident' ? all.find((fact) => read.some((reading) => reading.rides[fact.id] === offered.rideId)) : undefined;
    const ids = [...chosen.flatMap((sentence) => sentence.facts ?? []), ...named].map((id) => id.toLowerCase());
    const pointed = [trip, ...ids.map((id) => all.find((fact) => fact.id.toLowerCase() === id))].filter((fact): fact is Fact => fact !== undefined);
    // It read the account and named nothing: the official data goes next to the words anyway.
    const facts = [...new Set(pointed.length ? pointed : read.flatMap((reading) => reading.facts.filter((fact) => reading.main.includes(fact.id))))];
    // "Abajo está tu último viaje": the first fact of each sentence is never the one that does not fit.
    const promised = new Set([trip?.id, ...chosen.map((sentence) => sentence.facts?.[0])]);
    let room = MAX_FACTS - facts.filter((fact) => promised.has(fact.id)).length;
    const sources = chosen.map((sentence) => sentence.source).filter((source): source is Source => source !== undefined);
    return {
      text: chosen.map((sentence) => (/[.!?…]["”»)]?$/.test(sentence.text) ? sentence.text : `${sentence.text}.`)).join(' '),
      mood: feeling,
      facts: facts.filter((fact) => promised.has(fact.id) || room-- > 0),
      // The app knows it by its id, and puts the number of the police next to it.
      source: chosen.some(isSafety) ? { id: `guia/${SAFETY_GUIDE.id}`, title: SAFETY_GUIDE.title[locale], text: (approved ? SAFETY_GUIDE.text : EMERGENCY_OUTSIDE)[locale] } : mostUsed(sources),
      action: offered,
    };
  }

  function fallback(): Answer {
    return assemble((danger ? SAFETY : FALLBACK).map((id) => sentences.get(id)!), danger ? 'serious' : 'normal', { type: 'ticket' }, []);
  }
}

/** The official text that most of the sentences come from; the first one, if they tie. */
function mostUsed(sources: Source[]): Source | null {
  const times = (one: Source) => sources.filter((source) => source.id === one.id).length;
  return sources.reduce<Source | null>((best, source) => (best && times(best) >= times(source) ? best : source), null);
}
