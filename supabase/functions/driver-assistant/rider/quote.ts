// What a quote is filled in with. The model says from where, to where and when; only what the passenger
// wrote themselves is kept, and the rest is left empty for them to choose: a wrong place is a false price.
// The price is worked out by the app (getLocalFareEstimate), which also decides if that hour is possible.
import type { Action } from '../types.ts';

const plain = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const ARTICLE = /^(?:(?:a|al|el|la|los|las|the|to|o|os|as|ao|aos) )+/;
const MAX_PLACE = 80;

/** The place as the model wrote it, without its article, if those words are in one of the passenger's messages. */
function place(value: unknown, said: readonly string[]): string | null {
  if (typeof value !== 'string') return null;
  const words = plain(value).replace(ARTICLE, '');
  if (!words || words.length > MAX_PLACE || !said.some((message) => ` ${message} `.includes(` ${words} `))) return null;
  return value.trim().split(/\s+/).slice(-words.split(' ').length).join(' ');
}

/** Somebody who names no day and no hour asks about now, whatever the model understood. */
const TIME = new RegExp(`\\b(?:${[
  'hoy|manana|pasado|tarde|noche|madrugada|mediodia|medianoche|hora|horas|dia|semana|lunes|martes|miercoles|jueves|viernes|sabado|domingo',
  'today|tomorrow|tonight|morning|afternoon|evening|night|noon|midnight|hour|hours|day|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday',
  'hoje|amanha|manha|cedo|noite|meio|semana|segunda|terca|quarta|quinta|sexta|sabado|domingo',
  'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre',
  'january|february|march|april|may|june|july|august|september|october|november|december',
  'janeiro|fevereiro|marco|maio|junho|julho|setembro|outubro|novembro|dezembro',
].join('|')})\\b|\\d`);

/** An hour of Cuba, "2026-12-29T05:00", that exists. */
function moment(value: unknown, said: readonly string[]): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !said.some((message) => TIME.test(message))) return null;
  const at = new Date(`${value}:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(value) ? value : null;
}

export function quoteAction({ desde, hasta, cuando }: Record<string, unknown>, said: readonly string[]): Action {
  const messages = said.map(plain);
  return { type: 'quote', from: place(desde, messages), to: place(hasta, messages), when: moment(cuando, messages) };
}
