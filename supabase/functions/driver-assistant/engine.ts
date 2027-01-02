// One turn: from the driver's question to an answer that can be shown. The model reads (the account,
// a guide) and answers with the ids of the sentences it chose, all of them ours (phrases.ts). What it
// writes is never shown. Code joins the sentences, draws the figures and turns the action into a card.
// It writes nothing anywhere: index.ts stores the result.
import { DRIVER } from './driver.ts';
import type { Reading } from './facts.ts';
import type { Guide } from './guides.ts';
import type { Pack } from './pack.ts';
import { EMERGENCY_OUTSIDE, GREETINGS, GUIDES_OUTSIDE, isCondition, LIGHT, needsApproval, type Needs, numbered, phrasesFor, reachable, shown } from './phrases.ts';
import { answerOf, published } from './prompt.ts';
import { costMicroUsd, MAX_CALLS, MAX_INPUT_CHARS, MAX_OUTPUT_TOKENS, MODELS, ProviderError, requestSize, RESERVE_MICRO_USD, weight, worstCost, type ChatMessage, type Complete, type Completion, type ToolCall } from './provider.ts';
import type { AccountTool, Action, Answer, Fact, Locale, Mood, PastTurn, PublishedQuestion, Source, Voice } from './types.ts';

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
/** Of published questions, in the order of the panel: more than twice the first twelve. */
const MAX_FAQ_CHARS = 12_000;
/** With less than this left, a call would not come back in time. */
const MIN_CALL_MS = 1500;
/** Scaleway counts what is asked per minute, all of us together: asking again at once is told the same. */
const RETRY_AFTER_MS = 2000;
const wait = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

export interface TurnInput {
  character: Voice;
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
  pause?: (ms: number) => Promise<void>;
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
  /** It comes from a reading of this account, whether or not it names a fact. */
  account?: true;
  /** "Si todavía no te aprobaron:", when what it says is only true then. */
  condition?: string;
}
const FALLBACK = ['no_se', 'equipo'];
/** Like an opening, they say nothing about what was asked. */
const NO_ANSWER = ['no_se', 'no_veo', 'equipo', 'explica', 'elige', 'otro_tema', 'boton', 'abajo'];
/** What answers who asks about reports. */
const ABOUT_REPORTS = ['reportar', 'reportes', 'mis_reportes'];
const AGAIN = JSON.stringify({ nota: 'Ya lo leíste: está más arriba.' });
const UNREADABLE = JSON.stringify({ error: 'No se pudo leer. No supongas ningún dato: usa no_veo y ofrece un ticket.' });
/** The two sentences that say what to do in danger. With either, the guide and the serious face. */
const SAFETY = ['a_salvo', 'sos'];
const isSafety = ({ id }: { id: string }): boolean => SAFETY.includes(id);
/** What nobody in danger is told: to look at the screen, to choose a subject, what we do not do or see, or how to wait for a driver or write to one. */
const NOT_IN_DANGER = ['explica', 'elige', 'solo_tu_cuenta', 'no_hago', 'otro_tema', 'automatico', 'triciclo_modelo', 'faq/late_driver'];
/** Nor what is charged, unless the question is about money too: "he won't get out if I don't give him the money". */
const CHARGES = ['de_mas', 'reclamo'];
const MONEY = /\b(?:cobr|pag|preci|preco|plata|dinero|dinheiro|cuest|cust|charg|pay|paid|money|price|cash|\d{2,})/;
/** The guide about the assistant is for who asks about it: the model took it for any other question too. */
const ITSELF = /\b(?:asistente|assistant|assistente|robot|bot|ia|ai|inteligencia|piquera|conversa\w*|guardan?|save|keep|privac\w*)\b/;
/** How to put money in. Who says that they have already paid is told not to do it again. */
const TOP_UP = /recarg|recarreg|top(?:ping)?[- ]?up/i;

/** The guide with the numbers to call: the two apps have one with this name. */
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
/** The names in it. The model can write anything there, and what is not text names nothing. */
const list = (value: unknown): string[] => (Array.isArray(value) ? value : [value])
  .flatMap((item) => (typeof item === 'string' ? item.split(/[,;]/) : [])).map((item) => item.trim()).filter(Boolean);

/** The first ones that fit. The panel has no limit of questions, and a request does. */
function thatFit({ faqs, approved, locale }: TurnInput): PublishedQuestion[] {
  let room = MAX_FAQ_CHARS;
  return faqs.filter((faq) => (room -= weight(JSON.stringify(published(faq, approved, locale))) + 4) >= 0);
}

export async function runTurn(input: TurnInput, deps: TurnDeps, pack: Pack = DRIVER): Promise<TurnResult> {
  const { character, locale, approved } = input;
  const faqs = thatFit(input);
  const isAccountTool = (name: string): name is AccountTool => (pack.accountTools as readonly string[]).includes(name);
  const safetyGuide = pack.guides.find((guide) => guide.id === SAFETY_GUIDE)!;
  /** A guide, in the sentences that this person can follow. */
  const stepsOf = (guide: Guide, prefix: string) => {
    const lines = numbered(prefix, guide.text[locale]);
    return approved ? lines : reachable(lines, locale);
  };
  const plain = input.question.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const readable = pack.guides.filter((guide) => (approved || GUIDES_OUTSIDE.includes(guide.id)) && (guide.id !== 'ayuda/asistente' || ITSELF.test(plain)));
  const model = MODELS[input.model];
  const readings = new Map<AccountTool, Reading | null>();
  const data: Partial<Record<AccountTool, Record<string, unknown>>> = {};
  const guides = new Map<string, Guide>();
  const size = (all: ChatMessage[]): number => requestSize(all, pack.tools, input.model);
  /** In danger, those two always go first. The model sees what this does not. */
  const danger = pack.danger(input.question);
  const used = { calls: 0, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };
  const result = (answer: Answer | null, outcome: string, keyRefused = false): TurnResult => ({ answer, outcome, keyRefused, usedTools: [...readings.keys()], ...used });
  if (!model) return result(null, 'unknown_model');

  // Everything that can be said in this turn. It grows with what the model reads.
  const sentences = new Map<string, Sentence>();
  const offer = (sentence: Sentence): void => { sentences.set(sentence.id.toLowerCase(), sentence); };
  for (const [id, by] of Object.entries(pack.openings)) if (by[character]) offer({ id, text: by[character][locale] });
  for (const [id, text, needs] of phrasesFor(approved, locale, pack.phrases)) offer({ id, text, ...needs });
  for (const faq of faqs) {
    const source = { id: `faq/${faq.topic}`, title: faq.question, text: faq.answer };
    publish(answerOf(faq, approved, locale), source);
  }
  function publish(lines: ReturnType<typeof numbered>, whole: Source): void {
    // The official text can be opened under the answer: only the ones that they can follow to the end.
    const source = lines.length === numbered('', whole.text).length ? whole : undefined;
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
    { role: 'system', content: pack.prompt({ ...input, history, faqs, guides: readable }) },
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
    let wordy = false;
    let failures = 0;
    while (used.calls < MAX_CALLS) {
      const left = deps.timeLeft();
      if (left < MIN_CALL_MS) return refused || wordy ? result(fallback(), 'fallback') : failed('timeout');
      const asked = size(messages);
      // The money that was reserved covers requests of this size, and what is left of it has to cover this one.
      if (asked > MAX_INPUT_CHARS || used.costMicroUsd + worstCost(model, asked) > RESERVE_MICRO_USD) return result(fallback(), 'fallback');
      const last = refused > 0 || used.calls === MAX_CALLS - 1;
      used.calls += 1;
      let completion: Completion;
      try {
        completion = await deps.complete({ messages, tools: pack.tools, force: last ? 'responder' : 'any', timeoutMs: left });
      } catch (error) {
        // Only an error of theirs says that nothing was written. Any other may be billed: the dearest one.
        if (!(error instanceof ProviderError && error.code === 'http')) spend(asked, MAX_OUTPUT_TOKENS);
        const spare = deps.timeLeft() - MIN_CALL_MS;
        if (error instanceof ProviderError && error.retryable && failures === 0 && spare >= 0) {
          failures += 1;
          await (deps.pause ?? wait)(Math.min(RETRY_AFTER_MS, spare));
          continue;
        }
        return error instanceof ProviderError ? failed(`provider_${error.code}`, error.refusesKey) : failed('provider_error');
      }
      spend(completion.inputTokens, completion.outputTokens);

      // They go back to the model, and a call that was cut in the middle is not JSON: their server would refuse it.
      // The model also leaves the name empty at times. With sentences in it, it is the answer; a name that their
      // server would not take back is left out.
      const calls = completion.toolCalls.map((call) => {
        const args = parse(call.arguments);
        const known = isAccountTool(call.name) || call.name === 'leer_guia' || call.name === 'responder';
        return { ...call, name: !known && 'frases' in args ? 'responder' : call.name, arguments: JSON.stringify(args) };
      }).filter((call) => /^[\w-]{1,64}$/.test(call.name));
      if (!last && calls.some((call) => isAccountTool(call.name) || call.name === 'leer_guia')) {
        // An answer that came with the readings was chosen without them: it is not used.
        // Nor is what it wrote next to them: some versions of their server refuse words and calls together.
        messages.push({ role: 'assistant', content: '', toolCalls: calls });
        const contents = await Promise.all(calls.map(read));
        calls.forEach((call, index) => messages.push({ role: 'tool', toolCallId: call.id, content: contents[index] }));
        continue;
      }

      const args = parse(calls.find((call) => call.name === 'responder')?.arguments ?? '{}');
      const answer = compose(args, last);
      if (answer) return result(answer, answer.text.includes(pack.phrases.no_se!.text[locale]) ? 'fallback' : 'ok');
      // It named a reading among the sentences, or needs one for what it offers: it is asking for it.
      const meant = last ? [] : [...new Set([...list(args.frases), ...(reportsTrip(args) ? [pack.trips] : [])])].filter(notRead);
      if (meant.length) {
        const contents = await Promise.all(meant.map((name) => read({ id: '', name, arguments: '{}' })));
        messages.push({ role: 'assistant', content: '', toolCalls: calls });
        calls.forEach((call) => messages.push({ role: 'tool', toolCallId: call.id, content: contents.join('\n') }));
        continue;
      }
      // It wrote its own words. Told that they are not used, it gives up and says that it does not know: the same
      // question again gets the sentences, and it can still read the account.
      if (!calls.length && !wordy && !last) {
        wordy = true;
        continue;
      }
      refused += 1;
      if (refused > 1 || !calls.length) break;
      const why = 'No elegiste ninguna frase que exista. Vuelve a llamar a responder y pon en "frases" de una a cuatro ids de las listas, tal como están escritos. Si ninguna contesta, usa no_se.';
      messages.push({ role: 'assistant', content: '', toolCalls: calls });
      calls.forEach((call) => messages.push({ role: 'tool', toolCallId: call.id, content: why }));
    }
    return refused ? result(fallback(), 'fallback') : failed('no_answer');
  }

  function notRead(name: string): name is AccountTool {
    return isAccountTool(name) && !readings.has(name);
  }

  async function read({ name, arguments: json }: ToolCall): Promise<string> {
    if (isAccountTool(name)) {
      if (readings.has(name)) return AGAIN;
      readings.set(name, null);
      try {
        const value = await deps.readAccount(name);
        const reading = pack.read(name, value, locale, approved);
        if (!reading) return UNREADABLE;
        readings.set(name, reading);
        data[name] = value as Record<string, unknown>;
        const frases = reading.says.filter((sentence) => approved || !needsApproval(sentence.text, locale)).map((sentence) => {
          const id = `C${++said}`;
          offer({ id, account: true, ...sentence });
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

  /** With the form to report a trip. Only an app that has one. */
  function reportsTrip(args: Record<string, unknown>): boolean {
    return pack.reports === true && args.accion === 'problema_viaje';
  }

  function mood(offered: Action | null, inDanger: boolean): Mood {
    const feeling = pack.feeling(data);
    if (feeling === 'bad' || offered?.type === 'ticket' || offered?.type === 'incident' || inDanger) return 'serious';
    return feeling === 'good' ? 'glad' : 'normal';
  }

  /** The sentences that exist, once each. A model that names a question means its answer. */
  function find(ids: string[]): Sentence[] {
    return [...new Set(ids.flatMap((name) => {
      const id = (/[\p{L}\p{N}_]+(?:\.\d+)?/u.exec(name)?.[0] ?? '').toLowerCase();
      const one = sentences.get(id);
      return one ? [one] : [...sentences.values()].filter((sentence) => sentence.from === `faq/${id}`);
    }))];
  }

  /** null when the model chose nothing that says something. In danger, two of ours go first, whatever it chose:
   *  also when it was the model who saw it, and named only one of them, or the last. */
  function compose(args: Record<string, unknown>, last: boolean): Answer | null {
    const names = list(args.frases);
    // What a driver wants about a report is said by the model, in "reporte": it read the question, in their language. No
    // list of words knows every way to ask for one, to refuse it or to say whose trip it was. What is kept here does not
    // depend on them: danger, the trip that was chosen, and that it exists.
    const report = pack.reports && typeof args.reporte === 'string' ? args.reporte.trim().toLowerCase() : '';
    const incident = reportsTrip(args);
    // They want to report a trip, and it forgot the button.
    const forgotten = args.accion === 'ninguna' && report === 'quiere';
    const rides = readings.get(pack.trips)?.rides ?? {};
    // What the app offers for what the model chose.
    const proposed = (trip: unknown, accion = args.accion): Action | null => pack.action({ ...args, accion, viaje: trip }, readings, approved,
      [...input.history.filter((turn) => turn.sameConversation).map((turn) => turn.question), input.question]);
    // It also names data among the sentences ("V1"): that is what it wants to show.
    const known = [...readings.values()].flatMap((reading) => reading?.facts ?? []).map(({ id }) => id.toUpperCase());
    const figures = names.filter((name) => known.includes(name.toUpperCase()));
    const reported = incident || forgotten ? list(args.viaje).filter((id) => rides[id.toUpperCase()]) : [];
    const below = [...list(args.datos), ...figures, ...reported];
    // "Your last trip is below", and what it names or reports is another one: that one is shown, and nothing calls it the last.
    const isTrip = (id: string): boolean => /^V\d+$/i.test(id) || id.toUpperCase() in rides;
    const about = below.filter(isTrip).map((id) => id.toUpperCase());
    const ofAnother = ({ newest, facts = [] }: Sentence): boolean => newest === true && about.length > 0 && !facts.some((id) => about.includes(id));
    const picked = [...new Set(find(names).flatMap((sentence) => (ofAnother(sentence) ? find(['abajo']) : [sentence])))];
    // What happened to somebody else is not seen here: who wants to report it is told so, and who can look, and nothing of
    // this account goes with it. Also when the model says so and points at a trip: it contradicts itself, a ticket reaches
    // the team all the same, and the report of the wrong trip accuses the passenger of that one.
    const refuses = report === 'rechaza';
    const tapped = proposed(args.viaje);
    const ofATrip = incident || (tapped !== null && 'rideId' in tapped && tapped.rideId !== undefined);
    // How a report is made, what comes of it or where it is seen is an answer by itself, whoever it is about.
    const general = args.accion === 'ninguna' && picked.some(({ id }) => ABOUT_REPORTS.includes(id)) && !picked.some(({ id }) => id === 'solo_tu_cuenta');
    const elsewhere = (report === 'ajeno' && !general)
      || (!refuses && picked.some(({ id }) => id === 'solo_tu_cuenta') && (ofATrip || report === 'quiere'));
    /** Also a general question about somebody else: nothing of this account goes with it. */
    const ofOthers = elsewhere || report === 'ajeno';
    // A ticket is for what the team can answer, so it was not another subject: it does not know, unless something
    // else answers. Nobody in danger is told either of them.
    const answers = danger || picked.some((sentence) => isSafety(sentence) || !(sentence.id in pack.openings || NO_ANSWER.includes(sentence.id)));
    // Those two go first: a long answer is cut at the end, and they say why there is a button.
    const wanted = [...(elsewhere ? find(['solo_tu_cuenta', 'equipo']) : []),
      ...picked.filter(({ account, data, unread }) => !ofOthers || !(account || data || unread))
        .flatMap((sentence) => (sentence.id !== 'otro_tema' || args.accion !== 'ticket' ? [sentence] : answers ? [] : find(FALLBACK)))];
    // What it named and is not a sentence: a reading that it needs, or an id that does not exist. While it can
    // be asked again, none of ours takes the place of what it wanted to say.
    const missing = last ? [] : names.filter((name) => !find([name]).length && !figures.includes(name));
    const named = [...new Set([...(danger || wanted.some(isSafety) ? find(SAFETY) : []), ...wanted])];
    // Something that was found is not a problem of the trip, and neither is what happened to somebody else.
    const noTrip = elsewhere || wanted.some(({ id }) => id === 'objeto') || (incident && refuses);
    // It reports a trip without having read which ones there are: it reads them first. In danger it is a person, and no trip.
    if (!last && incident && !noTrip && !named.some(isSafety) && notRead(pack.trips)) return null;
    if (missing.some(notRead) && named.every(({ id }) => id in pack.openings || NO_ANSWER.includes(id))) return null;
    // The trip that it chose, never another one: one that does not exist goes to a person, in action(). When it chose none
    // (it also fills it in empty), the first of the answer that exists, and the last trip if the answer names none.
    const shown = [...picked.flatMap((sentence) => sentence.facts ?? []), ...below].filter(isTrip);
    const omitted = args.viaje == null || (typeof args.viaje === 'string' && !args.viaje.trim());
    const trip = omitted ? shown.find((id) => rides[id.toUpperCase()]) ?? shown[0] : args.viaje;
    const asked = noTrip ? null
      : incident || (forgotten && trip !== undefined) ? proposed(trip === undefined ? 'V1' : trip, 'problema_viaje')
      : tapped;
    const inDanger = named.some(isSafety);
    // In danger, a person: not a form about a ride, which may not even be this one. Nor a receipt: a passenger's ticket
    // says which trip it is about, when the model chose it.
    const offered: Action | null = inDanger ? (asked && asked.type !== 'incident' && 'rideId' in asked ? { type: 'ticket', rideId: asked.rideId } : { type: 'ticket' })
      : named.some((sentence) => sentence.person) && (!asked || asked.type === 'navigate' || asked.type === 'quote') ? { type: 'ticket' }
      : asked ?? named.map(({ id, from }) => pack.goes?.[id] ?? pack.goes?.[from ?? '']).find((action) => action !== undefined) ?? null;
    const feeling = mood(offered, inDanger);
    const read = [...readings.values()].some((reading) => reading !== null);
    const unread = [...readings.values()].includes(null);
    const money = MONEY.test(plain);
    const paid = named.some(({ id }) => id === 'recarga_falta');
    /** True on its own, and wrong next to the others. */
    const amiss = ({ id, from, text }: Sentence): boolean => (inDanger && (NOT_IN_DANGER.includes(id) || NOT_IN_DANGER.includes(from ?? '') || (!money && CHARGES.includes(id))))
      || (paid && id !== 'recarga_falta' && TOP_UP.test(text))
      // "Tell me which trip it was" is for who asks how: here they have said it, and there is the button.
      || (id === 'reportar' && offered !== null);
    const kept = named.filter((sentence) => !(sentence.id in pack.openings) && !amiss(sentence) && (!sentence.button || offered) && (!sentence.quote || offered?.type === 'quote') && (!sentence.data || read) && (!sentence.unread || unread));
    // "Your balance is below. Your movements are below": the last one says it, and before "your data" any of them.
    const points = kept.filter((sentence) => sentence.points);
    const pointer = points.filter((sentence) => sentence.facts?.length).at(-1) ?? points[0];
    // A person is offered once, "I don't know" is said once, and "what is it about?" only on its own.
    const helped = kept.some((sentence) => sentence.person && sentence.id !== 'equipo' && sentence.id in pack.phrases);
    // The button is named once too: "you have to tap it" already says where it is.
    const has = (id: string) => kept.some((other) => other.id === id);
    const rest = kept.filter((sentence) => (!sentence.points || sentence === pointer) && !(helped && sentence.id === 'equipo') && !(sentence.id === 'elige' && kept.length > 1)
      && !(sentence.id === 'no_se' && has('otro_tema')) && !(sentence.id === 'boton' && has('confirmar')));
    // It only named what goes below, as if it were a sentence.
    if (!rest.length && figures.length && !ofOthers) rest.push(sentences.get('abajo')!);
    // "I understand", and no more: who is upset is asked what happened. Not who has just said to leave it.
    if (!rest.length && !missing.length && named.some(({ id }) => id === 'entiendo' || id === 'lamento')) rest.push(sentences.get(refuses ? 'no_mando' : 'explica')!);
    // It only named the screen, as if it were a sentence, or how to do what the button does.
    if (!rest.length && (offered?.type === 'navigate' || (offered && named.some(({ id }) => id === 'reportar')))) rest.push(sentences.get('boton')!);
    // "Tell me what you need" is for who has not said it.
    const opening = named.find(({ id }) => id in pack.openings && !(rest.length && GREETINGS.includes(id)) && !(id === 'entiendo' && rest.some((other) => other.id === 'no_mando')) && (inDanger ? id === 'lamento' : feeling !== 'serious' || !LIGHT.includes(id)));
    // Two that follow each other under the same condition say it once.
    let under: string | undefined;
    let room = MAX_TEXT;
    const chosen = [...(opening ? [opening] : []), ...rest].slice(0, MAX_SENTENCES).map((sentence) => {
      const text = sentence.condition && sentence.condition !== under ? `${sentence.condition} ${sentence.text}` : sentence.text;
      under = sentence.condition;
      return { ...sentence, text };
    }).filter((sentence) => (room -= sentence.text.length + 1) >= 0);
    return rest.length || (!missing.length && opening && GREETINGS.includes(opening.id)) ? assemble(chosen, feeling, offered, ofOthers ? null : below, !rest.some(({ id }) => id === 'no_se')) : null;
  }

  /** `named` null: the answer is not about this account, and none of its data goes below. `official` false: the model read it
   *  and says that it does not know, so what it read is not the answer either. */
  function assemble(chosen: Sentence[], feeling: Mood, offered: Action | null, named: string[] | null, official = true): Answer {
    const read = named ? [...readings.values()].filter((reading): reading is Reading => reading !== null) : [];
    const all = read.flatMap((reading) => reading.facts);
    // The trip that is reported goes first, then what the sentences talk about, then what the model named.
    const about = offered && 'rideId' in offered ? offered.rideId : undefined;
    const trip = about ? all.find((fact) => read.some((reading) => reading.rides[fact.id] === about)) : undefined;
    const ids = [...chosen.flatMap((sentence) => sentence.facts ?? []), ...(named ?? [])].map((id) => id.toLowerCase());
    const pointed = [trip, ...ids.map((id) => all.find((fact) => fact.id.toLowerCase() === id))].filter((fact): fact is Fact => fact !== undefined);
    // It read the account and named nothing: the official data goes next to the words anyway.
    const facts = [...new Set(pointed.length || !official ? pointed : read.flatMap((reading) => reading.facts.filter((fact) => reading.main.includes(fact.id))))];
    // "Abajo está tu último viaje": the first fact of each sentence is never the one that does not fit.
    const promised = new Set([trip?.id, ...chosen.map((sentence) => sentence.facts?.[0])]);
    let room = MAX_FACTS - facts.filter((fact) => promised.has(fact.id)).length;
    const sources = chosen.map((sentence) => sentence.source).filter((source): source is Source => source !== undefined);
    const said = (some: Sentence[]) => some.map(({ text }) => (/[.!?…]["”»)]?$/.test(text) ? text : `${text}.`)).join(' ');
    return {
      text: said(chosen),
      ...(chosen.some((sentence) => sentence.button || sentence.quote) ? { withoutButton: said(chosen.filter((sentence) => !sentence.button && !sentence.quote)) } : null),
      mood: feeling,
      facts: facts.filter((fact) => promised.has(fact.id) || room-- > 0),
      // The app knows it by its id, and puts the number of the police next to it.
      source: chosen.some(isSafety) ? { id: `guia/${safetyGuide.id}`, title: safetyGuide.title[locale], text: (approved ? safetyGuide.text : EMERGENCY_OUTSIDE)[locale] } : mostUsed(sources),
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
