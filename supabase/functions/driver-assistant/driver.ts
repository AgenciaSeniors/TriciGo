// La Piquera: the pack of the driver app.
import { soundsLikeDanger } from './danger.ts';
import { readAccount } from './facts.ts';
import { GUIDES } from './guides.ts';
import type { Pack } from './pack.ts';
import { OPENINGS, PHRASES } from './phrases.ts';
import { systemPrompt, TOOLS } from './prompt.ts';
import { ACCOUNT_TOOLS } from './types.ts';

/** They want to tell the team about something that happened. */
const REPORTS = /\b(?:reportar|reporto|report|relatar|denunciar|quejarme)\b/;

export const DRIVER: Pack = {
  openings: OPENINGS,
  phrases: PHRASES,
  guides: GUIDES,
  danger: soundsLikeDanger,
  accountTools: ACCOUNT_TOOLS,
  tools: TOOLS,
  prompt: systemPrompt,
  read: readAccount,
  action({ accion, viaje }, readings, approved, questions) {
    const last = (questions.at(-1) ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    // With their trips read, and no other button: the one to report it is what they asked for.
    const reports = accion === 'ninguna' && REPORTS.test(last) && readings.get('mis_viajes_y_ofertas')?.rides?.V1;
    switch (reports ? 'problema_viaje' : accion) {
      case 'recargar': return approved ? { type: 'navigate', screen: 'recharge' } : null;
      case 'documentos': return { type: 'navigate', screen: 'documents' };
      case 'vehiculos': return { type: 'navigate', screen: 'vehicles' };
      case 'conectarme': return approved ? { type: 'navigate', screen: 'connect' } : null;
      case 'ticket': return { type: 'ticket' };
      // Only what the server says can be requested, read in this turn.
      case 'revision': return readings.get('mi_aprobacion')?.canRequestReview ? { type: 'review' } : null;
      case 'problema_viaje': {
        const rides = readings.get('mis_viajes_y_ofertas')?.rides ?? {};
        const rideId = rides[typeof viaje === 'string' && viaje.trim() ? viaje.trim().toUpperCase() : 'V1'];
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
