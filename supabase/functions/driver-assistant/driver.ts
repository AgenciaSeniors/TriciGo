// La Piquera: the pack of the driver app.
import { soundsLikeDanger } from './danger.ts';
import { readAccount } from './facts.ts';
import { GUIDES } from './guides.ts';
import type { Pack } from './pack.ts';
import { OPENINGS, PHRASES } from './phrases.ts';
import { systemPrompt, TOOLS } from './prompt.ts';
import { ACCOUNT_TOOLS } from './types.ts';

/** They want to tell the team about something that happened. Not "me reportó": somebody reported them. */
const REPORTS = /\b(?:reportar|report|relatar|denunciar|quejarme)\b/;

export const DRIVER: Pack = {
  openings: OPENINGS,
  phrases: PHRASES,
  guides: GUIDES,
  danger: soundsLikeDanger,
  accountTools: ACCOUNT_TOOLS,
  tools: TOOLS,
  prompt: systemPrompt,
  read: readAccount,
  action({ accion, viaje }, readings, approved, questions, about) {
    const last = (questions.at(-1) ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    // They want to report the trip that the answer is about, and the model forgot the button.
    const reported = accion === 'ninguna' && REPORTS.test(last) ? about : undefined;
    const letter = reported ?? (typeof viaje === 'string' && viaje.trim() ? viaje.trim().toUpperCase() : 'V1');
    switch (reported ? 'problema_viaje' : accion) {
      case 'recargar': return approved ? { type: 'navigate', screen: 'recharge' } : null;
      case 'documentos': return { type: 'navigate', screen: 'documents' };
      case 'vehiculos': return { type: 'navigate', screen: 'vehicles' };
      case 'conectarme': return approved ? { type: 'navigate', screen: 'connect' } : null;
      case 'ticket': return { type: 'ticket' };
      // Only what the server says can be requested, read in this turn.
      case 'revision': return readings.get('mi_aprobacion')?.canRequestReview ? { type: 'review' } : null;
      case 'problema_viaje': {
        const rideId = readings.get('mis_viajes_y_ofertas')?.rides[letter];
        return rideId ? { type: 'incident', rideId } : { type: 'ticket' };
      }
      default: return null;
    }
  },
  feeling({ mi_aprobacion: approval, mi_saldo: balance, mi_reputacion: reputation }) {
    if (['rejected', 'suspended'].includes(String(approval?.status)) || Object.keys((approval?.rejected as object) ?? {}).length > 0
      || (approval?.vehicle as { review?: unknown } | null | undefined)?.review === 'rejected'
      || balance?.sufficient === false || balance?.frozen === true || Number(reputation?.pauseMinutesLeft) > 0) return 'bad';
    return approval?.status === 'approved' || Number(reputation?.stars) >= 4.5 ? 'good' : null;
  },
};
