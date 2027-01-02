// The passenger app: what can be read, said and offered there.
import { soundsLikeRiderDanger } from '../danger.ts';
import type { Pack } from '../pack.ts';
import { readRiderAccount } from './facts.ts';
import { RIDER_GUIDES } from './guides.ts';
import { RIDER_OPENINGS, RIDER_PHRASES } from './phrases.ts';
import { RIDER_TOOLS, riderPrompt } from './prompt.ts';
import { quoteAction } from './quote.ts';
import type { Action } from '../types.ts';

const TRIPS: Action = { type: 'navigate', screen: 'trips' };
const BOOK: Action = { type: 'navigate', screen: 'book' };

export const RIDER: Pack = {
  openings: RIDER_OPENINGS,
  phrases: RIDER_PHRASES,
  guides: RIDER_GUIDES,
  danger: soundsLikeRiderDanger,
  accountTools: ['mis_viajes', 'mi_saldo'],
  tools: RIDER_TOOLS,
  prompt: riderPrompt,
  read: readRiderAccount,
  trips: 'mis_viajes',
  action({ accion, viaje, ...args }, readings, _approved, said) {
    // Only a trip that was read in this turn: the model knows it by its letter, and never by its id.
    const rideId = typeof viaje === 'string' ? readings.get('mis_viajes')?.rides[viaje.trim().toUpperCase()] : undefined;
    switch (accion) {
      case 'billetera': return { type: 'navigate', screen: 'wallet' };
      case 'recargar': return { type: 'navigate', screen: 'recharge' };
      case 'mis_viajes': return { type: 'navigate', screen: 'trips' };
      case 'pedir_viaje': return { type: 'navigate', screen: 'book' };
      case 'abrir_viaje': return rideId ? { type: 'ride', rideId } : { type: 'navigate', screen: 'trips' };
      case 'cotizar': return quoteAction(args, said);
      case 'ticket': return rideId ? { type: 'ticket', rideId } : { type: 'ticket' };
      default: return null;
    }
  },
  goes: { 'faq/lost_item': TRIPS, solo_ultimos: TRIPS, abre_viaje: TRIPS, 'faq/request': BOOK, paquete: BOOK },
  feeling: ({ mi_saldo: balance }) => (balance?.frozen === true ? 'bad' : null),
};
