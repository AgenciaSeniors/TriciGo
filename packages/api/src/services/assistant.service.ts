// ============================================================
// TriciGo — the assistants (TG-38): La Piquera, of the drivers (00801), and the one of the
// passengers (00831). Their side: whether it is there, ask, say if it helped, write to the team.
// The panel's side: read the conversations.
// ============================================================

import type {
  AssistantApproval,
  AssistantAudience,
  AssistantCharacter,
  AssistantConversationFilter,
  AssistantLocale,
  AssistantProposalOutcome,
  AssistantReply,
  IncidentType,
  MyAssistant,
  MyRiderAssistant,
  PanelAssistantConversation,
  PanelAssistantStats,
  PanelAssistantTurn,
  RiderAssistantAction, RiderAssistantCharacter,
  TicketCategory,
} from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { AppError, isPostgrestTransportError, NetworkError } from '../errors';
import { callOpsRpc, isMissingRpc } from './_ops-rpc';

/** The database does not have the assistant yet (00801). */
export const ASSISTANT_UNAVAILABLE = 'ASSISTANT_UNAVAILABLE';
/** The function answers in 25 s at most; a slow network needs some more. */
const ASK_TIMEOUT_MS = 40_000;
const REPLIES = ['ok', 'busy', 'daily_limit', 'off', 'unavailable'];

export type ReviewRequestRefusal = 'not_driver' | 'not_under_review' | 'documents_pending' | 'too_soon';

async function read<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await getSupabaseClient().rpc(name, args);
  if (error) {
    if (isMissingRpc(error)) throw new AppError(`${name} is not deployed yet`, ASSISTANT_UNAVAILABLE, 503);
    if (isPostgrestTransportError(error)) throw new NetworkError();
    throw error;
  }
  return data as T;
}

/** Nobody tells anybody that the team has something without knowing which one it is. */
function sent(id: string | null): string {
  if (!id) throw new AppError('the card was not stored', ASSISTANT_UNAVAILABLE, 503);
  return id;
}

/** Off for a database that does not have it yet; without a network, nobody knows. */
async function mine<T>(name: string, withFacts: boolean): Promise<T | { available: false; reason: 'off' }> {
  try {
    return (await read<T | null>(name, { p_with_facts: withFacts })) ?? { available: false, reason: 'off' };
  } catch (error) {
    if (error instanceof AppError && error.code === ASSISTANT_UNAVAILABLE) return { available: false, reason: 'off' };
    throw error;
  }
}

interface Question {
  locale: AssistantLocale;
  text: string;
  conversationId: string | null;
  /** It identifies the question: after a lost answer, the same id brings the stored one back, and
   *  nobody pays or waits twice. */
  clientMessageId: string;
}

/** One question. `who` says which app it comes from. Throws NetworkError when nothing answered. */
async function ask<Action>(who: { character: AssistantCharacter } | { audience: 'rider'; character?: RiderAssistantCharacter }, question: Question): Promise<AssistantReply<Action>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS);
  try {
    const { data, error } = await getSupabaseClient().functions.invoke<AssistantReply<Action>>('driver-assistant', {
      body: {
        ...who, locale: question.locale, text: question.text,
        conversation_id: question.conversationId, client_message_id: question.clientMessageId,
      },
      signal: controller.signal,
    });
    if (error) {
      // With a response, the function (or its gateway) answered: asking again would not help.
      if ((error as { context?: unknown }).context instanceof Response) return { status: 'unavailable' };
      throw new NetworkError();
    }
    return data && REPLIES.includes(data.status) ? data : { status: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

/** "Did it help?" and what was done with the card. It never fails: it is not theirs to fix. */
async function rate(turnId: string, rating: { helped?: boolean; proposalOutcome?: AssistantProposalOutcome }): Promise<boolean> {
  try {
    return (await read<boolean>('rate_assistant_turn', {
      p_turn_id: turnId, p_helped: rating.helped ?? null, p_proposal_outcome: rating.proposalOutcome ?? null,
    })) === true;
  } catch {
    return false;
  }
}

export const assistantService = {
  /**
   * Whether the driver can use it, and how many questions are left today. With facts, also what the
   * greeting needs and the conversation of the last hours. It asks nothing of the model.
   */
  getMine: (withFacts = false) => mine<MyAssistant>('get_my_assistant', withFacts),
  ask: ({ character, ...question }: Question & { character: AssistantCharacter }): Promise<AssistantReply> => ask({ character }, question),
  rate,

  /**
   * What the driver confirmed in a card. The server writes it once: sent again with the same id, or with the
   * same words within ten minutes, it gives the id of the one that is already there.
   */
  async sendTicket(ticket: { id: string; category: TicketCategory; subject: string; text: string }): Promise<string> {
    return sent(await read<string | null>('send_assistant_ticket', { p_id: ticket.id, p_category: ticket.category, p_subject: ticket.subject, p_text: ticket.text }));
  },
  /** The same, about a trip of the driver. */
  async sendReport(report: { id: string; rideId: string; type: IncidentType; text: string }): Promise<string> {
    return sent(await read<string | null>('send_assistant_report', { p_id: report.id, p_ride_id: report.rideId, p_type: report.type, p_text: report.text }));
  },

  /** Asks the team to look at the application: a ticket, once a day, only with nothing missing. */
  async requestReview(): Promise<{ ticketId: string } | { refused: ReviewRequestRefusal }> {
    const result = await read<{ ticketId?: string; error?: ReviewRequestRefusal }>('request_driver_review');
    return result.ticketId ? { ticketId: result.ticketId } : { refused: result.error ?? 'not_driver' };
  },

  /** The state of the caller's application, with the reason of a rejection. null: it cannot be read. */
  async getMyApproval(): Promise<AssistantApproval | null> {
    return read<AssistantApproval | null>('assistant_my_approval');
  },

  // The panel -----------------------------------------------------------------------------------

  /** Without an app, the drivers: they are read with the functions of 00801, also before 00831. */
  async listConversations(params: { audience?: AssistantAudience; filter: AssistantConversationFilter; search: string; page: number; pageSize: number }): Promise<{
    rows: PanelAssistantConversation[];
    total: number;
  }> {
    const args = { p_filter: params.filter, p_search: params.search.trim() || null, p_limit: params.pageSize, p_offset: params.page * params.pageSize };
    const rows = params.audience === 'rider'
      ? await read<PanelAssistantConversation[] | null>('admin_assistant_conversations_of', { p_audience: 'rider', ...args })
      : await read<PanelAssistantConversation[] | null>('admin_assistant_conversations', args);
    return { rows: rows ?? [], total: rows?.[0]?.total_count ?? 0 };
  },

  async getTurns(conversationId: string): Promise<PanelAssistantTurn[]> {
    return (await read<PanelAssistantTurn[] | null>('admin_assistant_turns', { p_conversation_id: conversationId })) ?? [];
  },

  async getStats(days = 30, audience: AssistantAudience = 'driver'): Promise<PanelAssistantStats> {
    const args = { ...(audience === 'rider' ? { p_audience: audience } : null), p_days: days };
    return (await callOpsRpc('admin_assistant_stats', args, ASSISTANT_UNAVAILABLE)) as unknown as PanelAssistantStats;
  },
};

/** The one of the passenger app (00831): its own switch, limit and money. */
export const riderAssistantService = {
  /** With facts, also the first name and the conversation of the last hours. It asks nothing of the model. */
  getMine: (withFacts = false) => mine<MyRiderAssistant>('get_my_rider_assistant', withFacts),
  /** `character`: who they chose in La Parada; without one, the app itself answers. */
  ask: ({ character, ...question }: Question & { character?: RiderAssistantCharacter }): Promise<AssistantReply<RiderAssistantAction>> =>
    ask({ audience: 'rider', ...(character ? { character } : null) }, question),
  rate,

  /** What the passenger confirmed in the card, about one of their trips or none. Written once, as sendTicket of the drivers. */
  async sendTicket(ticket: { id: string; category: TicketCategory; subject: string; text: string; rideId?: string }): Promise<string> {
    return sent(await read<string | null>('send_rider_assistant_ticket', {
      p_id: ticket.id, p_category: ticket.category, p_subject: ticket.subject, p_text: ticket.text, p_ride_id: ticket.rideId ?? null,
    }));
  },
};
