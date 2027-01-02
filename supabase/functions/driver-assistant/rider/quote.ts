// What a quote is filled in with. The model says from where, to where and when; only what the passenger
// wrote themselves is kept: a wrong place is a false price. What they said and cannot be used is marked as
// `unclear`, because empty means that they said nothing, and then the app takes where they are and now.
// What is said later takes the place of what was said before, and the rest stays: with each of the three, the
// last message that names it decides.
// The price is worked out by the app (getLocalFareEstimate), which also decides if that hour is possible.
import { cubaTimeZone } from '../../_shared/cuba-time.ts';
import type { Action } from '../types.ts';
import { endsIn, type Ends } from './ends.ts';
import { inFigures, isFromNow, isTheHour, NOW, withoutHours } from './hour.ts';

type Quote = Extract<Action, { type: 'quote' }>;

const plain = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** "Mi trabajo", "del trabajo" and "desde mi trabajo" are the same place. A and O are streets too: "A y 23", "O entre 17 y 19". */
const BEFORE = /^(?:(?:a|al|de|del|desde|hasta|para|from|da|do|dos|das|el|la|los|las|the|to|o|os|as|ao|aos|mi|mis|my|meu|minha) )+(?!(?:y|e|entre|esq|esquina|and|between) )/;
/** The saved places of the passenger, unless it is somebody else's: "casa de mi mamá", "oficina de correos". */
const OWN = /^(?:casa|home|house|trabajo|trabalho|work|oficina|office|job)$/;
const MAX_PLACE = 80;
/** A word as it sounds: "abana bieja" is Habana Vieja. A letter alone is a street: C is not K. */
const sound = (words: string): string => words.split(' ').map((word) => (word.length < 3 ? word : word
  .replace(/(?<!c)h/g, '').replace(/v/g, 'b').replace(/z|c(?=[ei])/g, 's').replace(/qu(?=[ei])|c(?!h)/g, 'k').replace(/ll/g, 'y').replace(/(\p{L})\1+/gu, '$1'))).join(' ');
/** Where they are now is what the app takes when nothing is said. */
const HERE = /^(?:(?:tu|su|mi|my|your|sua|minha|current) )*(?:ubicacion|location|localizacao|posicion)(?: actual| atual)?$|^(?:aqui|aca|here|donde estoy|where i am|onde estou)$/;
/** There is one that is just "the airport". "Aeropuerto de Varadero" is another place. */
const AIRPORT = /^(?:jose marti )?(?:international )?(?:aeropuerto|airport|aeroporto)(?: internacional)?(?: jose marti)?(?: de la habana)?$/;
const AN_AIRPORT = /\b(aeropuerto|airport|aeroporto)\b(?! (?:de|del|of|in|en|em|do|da) (?!la habana))/;

/** The place as the model wrote it, with its signs ("Neptuno # 160"), if those words are in one of the passenger's messages. */
function place(value: string, said: readonly string[]): string | null {
  const words = plain(value).replace(BEFORE, '');
  if (!words || words.length > MAX_PLACE) return null;
  const found = new RegExp(`(?:^| )${sound(words)}(?= |$)${OWN.test(words) ? '(?! (?:de|del|da|do|das|dos|of) )' : ''}`);
  if (!said.some((message) => found.test(sound(message)))) return (AIRPORT.test(words) && said.map((message) => AN_AIRPORT.exec(message)?.[1]).find(Boolean)) || null;
  const kept = value.trim().split(/\s+/);
  while (kept.length > 1 && plain(kept.join(' ')) !== words) kept.shift();
  return kept.join(' ');
}

/** A day or an hour. A bare number and a date can be streets in Cuba: 23 y 12, 10 de Octubre, Quinta Avenida. */
const TIME = new RegExp(`\\b(?:${[
  'hoy|manana|(?<!boa )tarde|noche|madrugada|mediodia|medianoche|semana|lunes|martes|miercoles|jueves|viernes|sabado|domingo',
  'today|tomorrow|tonight|(?<!good )(?:morning|afternoon|evening|night)|noon|midnight|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday',
  'hoje|amanha|manha|cedo|(?<!boa )noite|(?:segunda|terca|quarta|quinta|sexta) feira|na (?:segunda|terca|quarta|quinta|sexta)(?! avenida)',
  '(?:a|para|sobre|desde|tipo) las? \\d{1,2}|(?:at|by|around|as) \\d{1,2}|\\d{1,2} ?(?:am|pm|a m|p m|hs?|hrs|horas?|hours?|dias?|days?|minutos?|minutes?|o clock)|\\d{1,2}:\\d{2}',
  '(?:dentro de|en|in|em|daqui a) \\w+ (?:horas?|hours?|dias?|days?|minutos?|minutes?)|(?:in|within) half an? hour',
].join('|')})\\b`);
const ALL_TIMES = new RegExp(TIME, 'g');
const ENGLISH_MONTHS = ['january|jan', 'february|feb', 'march', 'april|apr', 'may', 'june|jun', 'july|jul', 'august|aug', 'september|sept|sep', 'october|oct', 'november|nov', 'december|dec'];
const MONTHS = ['enero|janeiro', 'febrero|fevereiro', 'marzo|marco', 'abril', 'mayo|maio', 'junio|junho', 'julio|julho', 'agosto', 'septiembre|setiembre|setembro', 'octubre|outubro', 'noviembre|novembro', 'diciembre|dezembro']
  .map((names, index) => `${names}|${ENGLISH_MONTHS[index]}`.split('|'));
/** It could be one: with an hour from the model, the app asks. */
const MAYBE = new RegExp(`\\d|\\b(?:${MONTHS.flat().join('|')})\\b`);
/** The same words, with the colon of an hour kept. */
const withHours = (message: string): string => message.split(/(\d{1,2}:\d{2})/).map((piece, index) => (index % 2 ? piece : plain(piece))).join(' ');

/** The municipalities of packages/utils/src/cuba-geo.ts with a day or a month in their name (Deno does not import it; conversation.test.ts
 *  goes through all of them). "El 10 de octubre" is a date. */
const MUNICIPALITIES = /(?<!\b(?:el|dia|the) )\b(?:santo domingo|primero de enero|(?:diez|10) de octubre)\b/g;
/** The same words, with those names in one piece: what is inside is no day and no hour. */
const withNames = (message: string): string => message.replace(MUNICIPALITIES, (name) => `_${name.replaceAll(' ', '_')}`);

/** An hour of Cuba, "2026-12-29T05:00", that exists. */
function isMoment(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const at = new Date(`${value}:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(value);
}

const NUMBERS = ['', 'un|una|one|a|um|uma', 'dos|two|dois|duas', 'tres|three', 'cuatro|four|quatro', 'cinco|five', 'seis|six', 'siete|seven|sete', 'ocho|eight|oito', 'nueve|nine|nove', 'diez|ten|dez'].map((names) => names.split('|'));
const IN_DAYS = /\b(?:dentro de|en|in|em|daqui a) (\d{1,2}|[a-z]+) (dias?|days?|semanas?|weeks?)\b/g;
const WEEKDAYS = [
  'domingos?|sundays?', 'lunes|mondays?|segunda', 'martes|tuesdays?|terca', 'miercoles|wednesdays?|quarta', 'jueves|thursdays?|quinta', 'viernes|fridays?|sexta', 'sabados?|saturdays?',
  // "Segunda" and "Quinta" are also avenues: a day is "segunda-feira", "na segunda" and "segunda às 8".
].map((names) => new RegExp(`\\b(?:${names.replace(/(segunda|terca|quarta|quinta|sexta)$/, '$1 feira|na $1(?! avenida)|(?<!\\bla )$1(?= as \\d| a (?:tarde|noite)\\b| de (?:manha|noite)\\b|$)')})\\b`));
/** "El 29", "el 29 de diciembre", "dia 29", "the 29th", "December 29". Not "el 23 y 12", "the 5th avenue" or "10 de Octubre": those are places. */
const TH = '(?:ro|st|nd|rd|th)?';
const NOT_A_DAY = '(?! ?(?:y|e|entre|and|esq|esquina|de|street|st|avenue|ave|am|pm|a m|p m|horas?|minutos?)\\b)';
const DATES = [
  new RegExp(`\\b(?:el|dia|the) (?<number>\\d{1,2})${TH}(?: (?:de |of )?(?<month>${MONTHS.flat().join('|')}))?\\b${NOT_A_DAY}`, 'g'),
  new RegExp(`\\b(?<month>${ENGLISH_MONTHS.join('|')}) (?<number>\\d{1,2})${TH}\\b${NOT_A_DAY}`, 'g'),
  new RegExp(`\\b(?<number>\\d{1,2})${TH} (?:of )?(?<month>${ENGLISH_MONTHS.join('|')})\\b`, 'g'),
];
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/** What the clock says in Cuba, as the model writes an hour. */
const inCuba = (at: number): string => new Intl.DateTimeFormat('sv-SE', { timeZone: cubaTimeZone(at), dateStyle: 'short', timeStyle: 'short' }).format(at).replace(' ', 'T');
/** "A las 5 de la mañana", said at night, is not now: it is asked which day. What was minutes ago is now: the answer also takes its time. */
const isPast = (when: string): boolean => when < inCuba(Date.now() - 10 * MINUTE_MS);

const TODAY = /\b(?:hoy|today|tonight|hoje|esta (?:manana|tarde|noche|madrugada|manha|noite)|this (?:morning|afternoon|evening))\b/;
/** Of the night of today, the hours after twelve are of tomorrow: "hoy a las 12 de la noche", "esta noche a la 1". */
const NIGHT = /\b(?:noche|(?<!boa )noite|(?<!good )night|tonight|medianoche|media noche|midnight|meia noite)\b/;
/** Another day, and nobody says which: "mejor la semana que viene". */
const SOME_DAY = new RegExp(`\\b(?:(?:semana|mes) (?:que viene|que vem|proxim[ao]|entrante)|proxim[ao] (?:semana|mes)|next (?:week|month)|fin de semana|fim de semana|weekend|otro dia|outro dia|another day|(?:en|em|in) (?:${MONTHS.flat().join('|')}))\\b`);

/** Whether `when` is one of the days that one message names, in each of the ways to say a day. `later`: the same and what came after. */
function daysIn(message: string, later: string, when: string): boolean[] {
  const today = Date.parse(inCuba(Date.now()).slice(0, 10));
  const day = Date.parse(when.slice(0, 10));
  const named: boolean[] = [];
  const after = (days: number) => named.push(day === today + days * DAY_MS);
  if (TODAY.test(message)) {
    const hour = when.slice(11);
    if ((hour < '05:00' && NIGHT.test(later)) || (hour < '07:00' && /\besta madrugada\b/.test(message))) after(1);
    after(0);
  }
  for (const [, count, unit] of message.matchAll(IN_DAYS)) {
    const many = /\d/.test(count!) ? Number(count) : NUMBERS.findIndex((names) => names.includes(count!));
    if (many > 0) after(/^(?:s|w)/.test(unit!) ? many * 7 : many);
  }
  if (/\b(?:pasado manana|day after tomorrow|depois d(?:e )?amanha)\b/.test(message)) after(2);
  else if (/(?<!\b(?:la|esta|de) )\bmanana\b|\b(?:tomorrow|amanha)\b/.test(message)) after(1);
  WEEKDAYS.forEach((names, index) => { if (names.test(message)) named.push(new Date(day).getUTCDay() === index && day - today < 14 * DAY_MS); });
  for (const { groups } of DATES.flatMap((dates) => [...message.matchAll(dates)])) {
    const date = new Date(day);
    named.push(date.getUTCDate() === Number(groups!.number) && (groups!.month ? MONTHS[date.getUTCMonth()]!.includes(groups!.month) : Math.abs(day - today) < 32 * DAY_MS));
  }
  if (!named.length && SOME_DAY.test(message)) named.push(false);
  return named;
}

/** Whether it is the day that they said. Without one it is the next time that it is that hour: no model takes it to another day. */
function isTheDay(when: string, messages: readonly string[]): boolean {
  for (let index = messages.length - 1; index >= 0; index--) {
    const named = daysIn(messages[index]!, messages.slice(index).join(' '), when);
    if (named.length) return named.includes(true);
    // "En dos horas" and "¿y ahora?" are the day and the hour (hour.ts).
    if (isFromNow(messages[index]!)) return true;
  }
  return when < inCuba(Date.now() + DAY_MS);
}

/** "Mañana no, el lunes", "perdón, a Guanabo": what comes after is another message. */
const CORRECTION = /\bn(?:o|ão|ao)\s*[,;]|\bn(?:o|ão|ao)\.\s+(?!\d)|\b(?:mejor(?: dicho)?|perd[oó]n|disculpa|digo|quise decir|sino|actually|instead|rather|i mean|i meant|sorry|wait|make it|better|quer dizer|quis dizer|na verdade|ali[aá]s|melhor|desculpe?a?)\b/i;
/** It asks for a price, and not about what was: an hour that it says is of a trip to come. */
const PRICE = /\b(?:cuanto|cuesta|sale|vale|precio|cotiza\w*|how much|price|cost|quanto|custa|preco)\b/;
const PAST = /\b(?:ayer|anoche|anteayer|yesterday|last night|ontem|cobraron|cobro|cobraram|cobrou|charged|paso|was|were|fue|foi)\b/;

/** `said`: what the passenger wrote in this conversation, the question of now last. */
export function quoteAction({ desde, hasta, cuando }: Record<string, unknown>, said: readonly string[]): Quote {
  const raw = said.flatMap((message) => message.split(CORRECTION));
  const latest = raw.length - said.at(-1)!.split(CORRECTION).length;
  const messages = raw.map(plain);
  const written = raw.map((message) => withNames(withHours(message)));
  const dated = messages.map(withNames);
  const figures = written.map(inFigures);
  const unclear: Quote['unclear'] = [];

  // Without the time, "a las 8" and "para mañana" are no places.
  const ends = figures.map((message) => endsIn(inFigures(plain(withoutHours(message).replace(ALL_TIMES, ' zzz '))).replace(/(?:zzz ?)+/g, '; ')));
  const given = { from: typeof desde === 'string' && !HERE.test(plain(desde)) ? desde.trim() : '', to: typeof hasta === 'string' ? hasta.trim() : '' };
  const isIn = (value: string, places: readonly string[]): boolean => {
    const words = sound(inFigures(plain(value).replace(BEFORE, '')));
    return places.some((each) => ` ${sound(each)} `.includes(` ${words} `) || (AIRPORT.test(words) && AN_AIRPORT.test(each)));
  };
  const end = (which: 'from' | 'to'): string | null => {
    const [value, other] = which === 'from' ? [given.from, given.to] : [given.to, given.from];
    const opposite = which === 'from' ? 'to' : 'from';
    const found = value ? place(value, messages) : null;
    const named = ends.findLastIndex((each) => each[which].length > 0 || (which === 'from' && each.here));
    const last = ends[named];
    // Where they are is what the app takes when nobody says from where: not when they did.
    if (!value) { if (which === 'from' && last && !last.here) unclear.push(which); return null; }
    // "¿Y de regreso?" is the same trip, the other way round.
    const [mine, notMine] = ends.slice(named + 1).some((each) => each.back) ? [last?.[opposite], last?.[which]] : [last?.[which], last?.[opposite]];
    const isLast = !last || isIn(value, mine!) || (!isIn(value, notMine!) && messages.slice(named).some((message) => place(value, [message])));
    const since = messages.findLastIndex((message) => place(value, [message]));
    const replaced = which === 'to' && ends.some(({ loose }, index) => index > since && loose !== null && !isIn(other || ' ', [loose]));
    if (found && isLast && !replaced) return found;
    unclear.push(which);
    return null;
  };
  const [from, to] = [end('from'), end('to')];

  const isTimed = (message: string): boolean => TIME.test(message);
  // With an hour from the model, one in words is also one: "a las ocho". Without it, "las dos" can be two women.
  const timed = written.some(isTimed) || (!!cuando && figures.some(isTimed));
  const hours = figures.map((message, index) => (cuando && daysIn(dated[index]!, '', String(cuando)).length ? message.replace(NOW, ' ') : message));
  const when = isMoment(cuando) && timed && !isPast(cuando) && isTheDay(cuando, dated) && isTheHour(cuando, hours, latest, inCuba) ? cuando : null;
  // An hour that they said for this trip, some messages ago, is still the one, unless they said "¿y ahora?".
  const kept = written.some((message, index) => index < latest && isTimed(message) && !PAST.test(message) && (PRICE.test(message) || ends[index]!.to.length > 0)
    && !written.slice(index + 1).some((later) => later.search(NOW) >= 0));
  if (!when && (cuando ? timed || figures.some((message) => MAYBE.test(message)) : kept || written.slice(latest).some(isTimed))) unclear.push('when');
  return { type: 'quote', from, to, when, unclear };
}
