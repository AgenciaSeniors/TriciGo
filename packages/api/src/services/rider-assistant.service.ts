// ============================================================
// TriciGo — the assistant of the passenger app (TG-38, 00886): its own switch, limit and money, and
// the same way to ask as the drivers'. In a file of its own: the review map finds who uses a service by
// the name of its file (docs/review/areas.json).
// ============================================================

import type { AssistantReply, MyRiderAssistant, RiderAssistantAction, RiderAssistantCharacter, TicketCategory } from '@tricigo/types';
import { askAssistant, myAssistant, rateAssistantTurn, readAssistant, storedCard, type AssistantQuestion } from './assistant.service';

export const riderAssistantService = {
  /** With facts, also the first name and the conversation of the last hours. It asks nothing of the model. */
  getMine: (withFacts = false) => myAssistant<MyRiderAssistant>('get_my_rider_assistant', withFacts),
  /** `character`: who they chose in La Parada. */
  ask: ({ character, ...question }: AssistantQuestion & { character: RiderAssistantCharacter }): Promise<AssistantReply<RiderAssistantAction>> =>
    askAssistant({ audience: 'rider', character }, question),
  rate: rateAssistantTurn,

  /** What the passenger confirmed in the card, about one of their trips or none. Written once, as sendTicket of the
   *  drivers, and sent as theirs: with sendCardTicketOrQueue, which keeps it on the phone when there is no connection. */
  async sendTicket(ticket: { id: string; category: TicketCategory; subject: string; text: string; rideId?: string }): Promise<string> {
    return storedCard(await readAssistant<string | null>('send_rider_assistant_ticket', {
      p_id: ticket.id, p_category: ticket.category, p_subject: ticket.subject, p_text: ticket.text, p_ride_id: ticket.rideId ?? null,
    }));
  },
};
