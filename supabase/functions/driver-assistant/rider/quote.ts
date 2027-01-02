// What a quote is filled in with. The model says from where, to where and when; only what the passenger
// wrote themselves is kept: a wrong place is a false price. What they said and cannot be used is marked as
// `unclear`, because empty means that they said nothing, and then the app takes where they are and now.
// The price is worked out by the app (getLocalFareEstimate), which also decides if that hour is possible.
import { cubaTimeZone } from '../../_shared/cuba-time.ts';
import type { Action } from '../types.ts';
import { inFigures, isTheHour } from './hour.ts';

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
const ENGLISH_MONTHS = ['january|jan', 'february|feb', 'march', 'april|apr', 'may', 'june|jun', 'july|jul', 'august|aug', 'september|sept|sep', 'october|oct', 'november|nov', 'december|dec'];
const MONTHS = ['enero|janeiro', 'febrero|fevereiro', 'marzo|marco', 'abril', 'mayo|maio', 'junio|junho', 'julio|julho', 'agosto', 'septiembre|setiembre|setembro', 'octubre|outubro', 'noviembre|novembro', 'diciembre|dezembro']
  .map((names, index) => `${names}|${ENGLISH_MONTHS[index]}`.split('|'));
/** It could be one: with an hour from the model, the app asks. */
const MAYBE = new RegExp(`\\d|\\b(?:${MONTHS.flat().join('|')})\\b`);
/** The same words, with the colon of an hour kept. */
const withHours = (message: string): string => message.split(/(\d{1,2}:\d{2})/).map((piece, index) => (index % 2 ? piece : plain(piece))).join(' ');

/** An hour of Cuba, "2026-12-29T05:00", that exists. */
function isMoment(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const at = new Date(`${value}:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(value);
}

const NUMBERS = ['', 'un|una|one|a|um|uma', 'dos|two|dois|duas', 'tres|three', 'cuatro|four|quatro', 'cinco|five', 'seis|six', 'siete|seven|sete', 'ocho|eight|oito', 'nueve|nine|nove', 'diez|ten|dez'].map((names) => names.split('|'));
const IN_DAYS = /\b(?:dentro de|en|in|em|daqui a) (\d{1,2}|[a-z]+) (dias?|days?|semanas?|weeks?)\b/g;
const WEEKDAYS = [
  'domingos?|sundays?', 'lunes|mondays?|segunda feira|na segunda(?! avenida)', 'martes|tuesdays?|terca feira|na terca(?! avenida)', 'miercoles|wednesdays?|quarta feira|na quarta(?! avenida)',
  'jueves|thursdays?|quinta feira|na quinta(?! avenida)', 'viernes|fridays?|sexta feira|na sexta(?! avenida)', 'sabados?|saturdays?',
].map((names) => new RegExp(`\\b(?:${names})\\b`));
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

/** Whether it is one of the days that were named. An hour with no day, or with one that is not in here, is not judged. */
function isTheDay(when: string, messages: readonly string[]): boolean {
  const today = Date.parse(inCuba(Date.now()).slice(0, 10));
  const day = Date.parse(when.slice(0, 10));
  const named: boolean[] = [];
  for (const message of messages) {
    const after = (days: number) => named.push(day === today + days * DAY_MS);
    for (const [, count, unit] of message.matchAll(IN_DAYS)) {
      const many = /\d/.test(count!) ? Number(count) : NUMBERS.findIndex((names) => names.includes(count!));
      if (many > 0) after(/^(?:s|w)/.test(unit!) ? many * 7 : many);
    }
    if (/\b(?:pasado manana|day after tomorrow|depois de amanha)\b/.test(message)) after(2);
    else if (/(?<!\b(?:la|esta|de) )\bmanana\b|\b(?:tomorrow|amanha)\b/.test(message)) after(1);
    WEEKDAYS.forEach((names, index) => { if (names.test(message)) named.push(new Date(day).getUTCDay() === index); });
    for (const { groups } of DATES.flatMap((dates) => [...message.matchAll(dates)])) {
      const date = new Date(day);
      named.push(date.getUTCDate() === Number(groups!.number) && (groups!.month ? MONTHS[date.getUTCMonth()]!.includes(groups!.month) : Math.abs(day - today) < 32 * DAY_MS));
    }
  }
  return !named.length || named.includes(true);
}

/** `said`: what the passenger wrote in this conversation, the question of now last. */
export function quoteAction({ desde, hasta, cuando }: Record<string, unknown>, said: readonly string[]): Quote {
  const messages = said.map(plain);
  const unclear: Quote['unclear'] = [];
  const read = (value: unknown, which: 'from' | 'to') => {
    if (typeof value !== 'string' || !value.trim()) return null;
    const found = place(value, messages);
    if (!found) unclear.push(which);
    return found;
  };
  const from = typeof desde === 'string' && HERE.test(plain(desde)) ? null : read(desde, 'from');
  const to = read(hasta, 'to');
  const written = said.map(withHours);
  // With an hour from the model, one in words is also one: "a las ocho". Without it, "las dos" can be two women.
  const figures = written.map(inFigures);
  const timed = written.map((message, index) => TIME.test(message) || (!!cuando && TIME.test(figures[index]!)));
  const when = isMoment(cuando) && timed.includes(true) && !isPast(cuando) && isTheDay(cuando, messages) && isTheHour(cuando, written, inCuba) ? cuando : null;
  if (!when && (cuando ? timed.includes(true) || figures.some((message) => MAYBE.test(message)) : timed.at(-1))) unclear.push('when');
  return { type: 'quote', from, to, when, unclear };
}
