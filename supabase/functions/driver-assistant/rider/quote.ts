// What a quote is filled in with. The model says from where, to where and when; only what the passenger
// wrote themselves is kept: a wrong place is a false price. What they said and cannot be used is marked as
// `unclear`, because empty means that they said nothing, and then the app takes where they are and now.
// The price is worked out by the app (getLocalFareEstimate), which also decides if that hour is possible.
import type { Action } from '../types.ts';

type Quote = Extract<Action, { type: 'quote' }>;

const plain = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** "Mi trabajo", "del trabajo" and "desde mi trabajo" are the same place. A and O are streets too: "A y 23", "O entre 17 y 19". */
const BEFORE = /^(?:(?:a|al|de|del|desde|hasta|para|from|da|do|dos|das|el|la|los|las|the|to|o|os|as|ao|aos|mi|mis|my|meu|minha) )+(?!(?:y|e|entre|esq|esquina|and|between) )/;
/** The saved places of the passenger, unless it is somebody else's: "casa de mi mamá", "oficina de correos". */
const OWN = /^(?:casa|home|house|trabajo|trabalho|work|oficina|office|job)$/;
const MAX_PLACE = 80;

/** The place as the model wrote it, with its signs ("Neptuno # 160"), if those words are in one of the passenger's messages. */
function place(value: string, said: readonly string[]): string | null {
  const words = plain(value).replace(BEFORE, '');
  if (!words || words.length > MAX_PLACE) return null;
  const found = new RegExp(`(?:^| )${words}(?= |$)${OWN.test(words) ? '(?! (?:de|del|da|do|das|dos|of) )' : ''}`);
  if (!said.some((message) => found.test(message))) return null;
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
  '(?:dentro de|en|in|em|daqui a) \\w+ (?:horas?|hours?|dias?|days?|minutos?|minutes?)',
].join('|')})\\b`);
/** It could be one: with an hour from the model, the app asks. */
const MAYBE = /\d|\b(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|january|february|march|april|may|june|july|august|september|october|november|december|janeiro|fevereiro|marco|maio|junho|julho|setembro|outubro|novembro|dezembro)\b/;
/** The same words, with the colon of an hour kept. */
const withHours = (message: string): string => message.split(/(\d{1,2}:\d{2})/).map((piece, index) => (index % 2 ? piece : plain(piece))).join(' ');

/** An hour of Cuba, "2026-12-29T05:00", that exists. */
function isMoment(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const at = new Date(`${value}:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(value);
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
  const from = read(desde, 'from');
  const to = read(hasta, 'to');
  const timed = said.map((message) => TIME.test(withHours(message)));
  const when = isMoment(cuando) && timed.includes(true) ? cuando : null;
  if (!when && (cuando ? timed.includes(true) || messages.some((message) => MAYBE.test(message)) : timed.at(-1))) unclear.push('when');
  return { type: 'quote', from, to, when, unclear };
}
