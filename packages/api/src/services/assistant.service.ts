// ============================================================
// TriciGo — the driver assistant, La Piquera (TG-38, 00801)
// The driver's side: whether it is there, ask, say if it helped, ask for a review.
// The panel's side: read the conversations.
// ============================================================

import type {
  AssistantApproval,
  AssistantCharacter,
  AssistantConversationFilter,
  AssistantLocale,
  AssistantProposalOutcome,
  AssistantReply,
  IncidentType,
  MyAssistant,
  PanelAssistantConversation,
  PanelAssistantStats,
  PanelAssistantTurn,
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

/** Nobody tells a driver that the team has something without knowing which one it is. */
function sent(id: string | null): string {
  if (!id) throw new AppError('the card was not stored', ASSISTANT_UNAVAILABLE, 503);
  return id;
}

export const assistantService = {
  /**
   * Whether the driver can use it, and how many questions are left today. With facts, also what the
   * greeting needs and the conversation of the last hours. It asks nothing of the model.
   */
  async getMine(withFacts = false): Promise<MyAssistant> {
    try {
      return await read<MyAssistant>('get_my_assistant', { p_with_facts: withFacts });
    } catch (error) {
      if (error instanceof AppError && error.code === ASSISTANT_UNAVAILABLE) return { available: false, reason: 'off' };
      throw error;
    }
  },

  /**
   * One question. `clientMessageId` identifies it: after a lost answer, the same id brings the
   * stored one back, and nobody pays or waits twice. Throws NetworkError when nothing answered.
   */
  async ask(question: {
    character: AssistantCharacter;
    locale: AssistantLocale;
    text: string;
    conversationId: string | null;
    clientMessageId: string;
  }): Promise<AssistantReply> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS);
    try {
      const { data, error } = await getSupabaseClient().functions.invoke<AssistantReply>('driver-assistant', {
        body: {
          character: question.character, locale: question.locale, text: question.text,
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
  },

  /** "Did it help?" and what the driver did with the card. It never fails: it is not theirs to fix. */
  async rate(turnId: string, rating: { helped?: boolean; proposalOutcome?: AssistantProposalOutcome }): Promise<boolean> {
    try {
      return (await read<boolean>('rate_assistant_turn', {
        p_turn_id: turnId, p_helped: rating.helped ?? null, p_proposal_outcome: rating.proposalOutcome ?? null,
      })) === true;
    } catch {
      return false;
    }
  },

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

  async listConversations(params: { filter: AssistantConversationFilter; search: string; page: number; pageSize: number }): Promise<{
    rows: PanelAssistantConversation[];
    total: number;
  }> {
    const rows = await read<PanelAssistantConversation[] | null>('admin_assistant_conversations', {
      p_filter: params.filter, p_search: params.search.trim() || null, p_limit: params.pageSize, p_offset: params.page * params.pageSize,
    });
    return { rows: rows ?? [], total: rows?.[0]?.total_count ?? 0 };
  },

  async getTurns(conversationId: string): Promise<PanelAssistantTurn[]> {
    return (await read<PanelAssistantTurn[] | null>('admin_assistant_turns', { p_conversation_id: conversationId })) ?? [];
  },

  async getStats(days = 30): Promise<PanelAssistantStats> {
    return (await callOpsRpc('admin_assistant_stats', { p_days: days }, ASSISTANT_UNAVAILABLE)) as unknown as PanelAssistantStats;
  },
};
