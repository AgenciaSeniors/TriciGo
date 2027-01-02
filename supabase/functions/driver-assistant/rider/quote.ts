// What a quote is filled in with. The model says from where, to where and when; only what the passenger
// wrote themselves is kept: a wrong place is a false price. What they said and cannot be used is marked as
// `unclear`, because empty means that they said nothing, and then the app takes where they are and now.
// Nobody can write down every way to correct a trip, so it goes by what a message leaves said: a place that
// the model does not give (ends.ts), and an hour or a day, also when the model gives none (hour.ts).
// The price is worked out by the app (getLocalFareEstimate), which also decides if that hour is possible.
import { cubaTimeZone } from '../../_shared/cuba-time.ts';
import type { Action } from '../types.ts';
import { BESIDES, HERE, inDoubt, inWords, ONLY_NO } from './ends.ts';
import { DENIES, inFigures, isFromNow, isTheHour, namesAnHour, NOW, withoutHours } from './hour.ts';

type Quote = Extract<Action, { type: 'quote' }>;

const plain = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** "Mi trabajo", "del trabajo" and "desde mi trabajo" are the same place. A and O are streets too: "A y 23", "O entre 17 y 19". */
const BEFORE = /^(?:(?:a|al|de|del|desde|hasta|para|from|da|do|dos|das|el|la|los|las|the|to|o|os|as|ao|aos|mi|mis|my|meu|minha) )+(?!(?:y|e|entre|esq|esquina|and|between) )/;
const MAX_PLACE = 80;
/** The place as the model wrote it, with its signs ("Neptuno # 160"). */
function place(value: unknown): string {
  const words = typeof value === 'string' ? plain(value).replace(BEFORE, '') : '';
  if (!words) return '';
  const kept = (value as string).trim().split(/\s+/);
  while (kept.length > 1 && plain(kept.join(' ')) !== words) kept.shift();
  return kept.join(' ');
}

const ENGLISH_MONTHS = ['january|jan', 'february|feb', 'march', 'april|apr', 'may', 'june|jun', 'july|jul', 'august|aug', 'september|sept|sep', 'october|oct', 'november|nov', 'december|dec'];
const MONTHS = ['enero|janeiro', 'febrero|fevereiro', 'marzo|marco', 'abril', 'mayo|maio', 'junio|junho', 'julio|julho', 'agosto', 'septiembre|setiembre|setembro', 'octubre|outubro', 'noviembre|novembro', 'diciembre|dezembro']
  .map((names, index) => `${names}|${ENGLISH_MONTHS[index]}`.split('|'));
/** The same words, with the colon of an hour kept. */
const withHours = (message: string): string => message.split(/(\d{1,2}:\d{2})/).map((piece, index) => (index % 2 ? piece : plain(piece))).join(' ');

/** The municipalities of packages/utils/src/cuba-geo.ts with a day or a month in their name (Deno does not import it, and
 *  conversation.test.ts goes through all). "El 10 de octubre" is a date. */
const MUNICIPALITIES = /(?<!\b(?:el|dia|the) )\b(?:santo domingo|primero de enero|(?:diez|10) de octubre)\b/g;
/** The same words, with those names in one piece: no day and no hour. */
const withNames = (message: string): string => message.replace(MUNICIPALITIES, (name) => `_${name.replaceAll(' ', '_')}`);

/** An hour of Cuba, "2026-12-29T05:00", that exists. */
function isMoment(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const at = new Date(`${value}:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(value);
}

const IN_DAYS = /\b(?:dentro de|en|in|em|daqui a) (\d{1,2}|una?|uma?|an?|one) (dias?|days?|semanas?|weeks?)\b/g;
const WEEKDAYS = [
  'domingos?|sundays?', 'lunes|mondays?|segunda', 'martes|tuesdays?|terca', 'miercoles|wednesdays?|quarta', 'jueves|thursdays?|quinta', 'viernes|fridays?|sexta', 'sabados?|saturdays?',
  // "Segunda" and "Quinta" are also avenues: a day is "segunda-feira", "na segunda" and "segunda às 8".
].map((names) => new RegExp(`\\b(?:${names.replace(/(segunda|terca|quarta|quinta|sexta)$/, '$1 feira|na $1(?! avenida)|(?<!\\bla )$1(?= as \\d| a (?:tarde|noite)\\b| de (?:manha|noite)\\b|$)')})\\b`, 'g'));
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
/** "A las 5 de la mañana", said at night, is not now: it is asked. What was minutes ago is: the answer also takes its time. */
const isPast = (when: string): boolean => when < inCuba(Date.now() - 10 * MINUTE_MS);

const TODAY = /\b(?:hoy|today|tonight|hoje|esta (?:manana|tarde|noche|madrugada|manha|noite)|this (?:morning|afternoon|evening))\b/;
/** Tonight, the hours after twelve are of tomorrow: "hoy a las 12 de la noche", "esta noche a la 1". */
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
    const isAfterTwelve = (hour < '05:00' && NIGHT.test(later)) || (hour < '07:00' && /\besta madrugada\b/.test(message));
    after(isAfterTwelve && day > today ? 1 : 0);
  }
  for (const [, count, unit] of message.matchAll(IN_DAYS)) after((Number(count) || 1) * (/^(?:s|w)/.test(unit!) ? 7 : 1));
  if (/^pasado$|\b(?:pasado manana|day after tomorrow|depois d(?:e )?amanha)\b/.test(message)) after(2);
  else if (/(?<!\b(?:la|esta|de) )\bmanana\b|\b(?:tomorrow|amanha)\b/.test(message)) after(1);
  WEEKDAYS.forEach((names, index) => { if (message.search(names) >= 0) named.push(new Date(day).getUTCDay() === index && day - today < 14 * DAY_MS); });
  for (const { groups } of DATES.flatMap((dates) => [...message.matchAll(dates)])) {
    const date = new Date(day);
    named.push(date.getUTCDate() === Number(groups!.number) && (groups!.month ? MONTHS[date.getUTCMonth()]!.includes(groups!.month) : Math.abs(day - today) < 32 * DAY_MS));
  }
  if (!named.length && SOME_DAY.test(message)) named.push(false);
  return named;
}

/** What is left of a message without its days. */
const withoutDays = (message: string): string => [IN_DAYS, ...DATES, ...WEEKDAYS].reduce((rest, each) => rest.replace(each, ' ; '), message);

/** Whether it is the day that they said. Without one it is the next time that it is that hour. */
function isTheDay(when: string, messages: readonly string[]): boolean {
  for (let index = messages.length - 1; index >= 0; index--) {
    const named = daysIn(messages[index]!, messages.slice(index).join(' '), when);
    // "Se canceló hoy, es mañana": of two, nobody knows which.
    if (named.length) return named.every(Boolean);
    // "En dos horas" and "¿y ahora?" are the day and the hour (hour.ts).
    if (isFromNow(messages[index]!)) return true;
  }
  return when < inCuba(Date.now() + DAY_MS);
}

/** "Mañana no, el lunes", "perdón, a Guanabo": what comes after is another message. */
const CORRECTION = /\bn(?:o|ão|ao)\s*[,;]|\bn(?:o|ão|ao)\.\s+(?!\d)|\b(?:mejor|perd[oó]n|d[ei]sculpa|digo|quise decir|sino|espera|mal|equivoqu[eé]|no{2,}|actually|instead|i mean|i meant|sorry|wait|make it|better|wrong|mistake|errei|quer dizer|na verdade|melhor)\b/i;
/** Of a trip that was. */
const PAST = /\b(?:ayer|anoche|anteayer|yesterday|last night|ontem|cobraron|cobro|cobraram|cobrou|charged|paso|was|were|fue|foi)\b/;

/** `said`: what the passenger wrote in this conversation, the question of now last. */
export function quoteAction({ desde, hasta, cuando }: Record<string, unknown>, said: readonly string[]): Quote {
  const raw = said.flatMap((message) => message.split(CORRECTION));
  const now = said.at(-1)!.split(CORRECTION);
  const latest = raw.length - now.length;
  const messages = raw.map(plain);
  const figures = raw.map((message) => inFigures(withNames(withHours(message))));
  const ends = { from: place(desde), to: place(hasta) };
  const places = (message: string): string[] => inWords(inFigures(withNames(message)));
  // Where they are is what the app takes when nothing is said.
  if (places(`desde ${plain(ends.from)}`).includes(HERE)) ends.from = '';
  const doubts = inDoubt(figures.map((message) => inWords(withoutDays(withoutHours(message)))), { from: places(plain(ends.from)), to: places(plain(ends.to)) });
  // "No, no": all of it is in doubt.
  const isDenied = (now.length > 1 || DENIES.test(messages.at(-1)!)) && messages.slice(latest).every((message) => ONLY_NO.test(message));
  const unclear: Quote['unclear'] = (['from', 'to'] as const).filter((end) => doubts.has(end) || (ends[end] && (isDenied || ends[end].length > MAX_PLACE)));

  const names = (message: string): boolean => namesAnHour(message) || daysIn(message, '', '2000-01-01T00:00').length > 0;
  // "¿Es seguro de noche?", "hoy hace calor": not when they go.
  const timed = figures.map((message) => (cuando || !inWords(message).some((word) => BESIDES.test(word)) ? message : message.replace(/\b(?:hoy|today|hoje|de noche|at night)\b/g, ' ')));
  let isTimed = false;
  for (const [index, message] of timed.entries()) {
    if (names(message)) isTimed ||= index >= latest || !PAST.test(message);
    // "¿Y ahora?"
    else if (!cuando && message.search(NOW) >= 0) isTimed = false;
  }
  const hours = figures.map((message) => (cuando && daysIn(message, '', String(cuando)).length ? message.replace(NOW, ' ') : message));
  const when = isMoment(cuando) && isTimed && !isPast(cuando) && isTheDay(cuando, figures) && isTheHour(cuando, hours, latest, inCuba) ? cuando : null;
  if (!when && (isTimed || (cuando && figures.some((message) => /\d/.test(message))))) unclear.push('when');
  // "The airport", by any of its names, in their words.
  const shown = (end: 'from' | 'to'): string | null => (!ends[end] || unclear.includes(end) ? null : places(plain(ends[end])).join() === '_airport' ? /\b(?:aeropuerto|airport|aeroporto)\b/.exec(messages.join(' '))![0] : ends[end]);
  return { type: 'quote', from: shown('from'), to: shown('to'), when, unclear };
}
