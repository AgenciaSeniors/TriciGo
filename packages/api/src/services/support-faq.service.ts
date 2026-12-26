// ============================================================
// TriciGo — the questions of the driver's Help (TG-32, 00800)
// The app reads the published ones; the panel edits them in the three languages.
// ============================================================

import type { AssistantLocale, PanelSupportFaq, SupportFaq, SupportFaqDraft, SupportFaqVersion } from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { AppError, isPostgrestTransportError, NetworkError } from '../errors';
import { callOpsRpc, isMissingRpc } from './_ops-rpc';

/** The database does not have the questions yet (00800). */
export const SUPPORT_FAQS_UNAVAILABLE = 'SUPPORT_FAQS_UNAVAILABLE';

/** What a function of the panel lists. */
async function listFrom<Row>(fn: string, args?: Record<string, unknown>): Promise<Row[]> {
  const { data, error } = await getSupabaseClient().rpc(fn, args);
  if (error) {
    if (isMissingRpc(error)) throw new AppError(`${fn} is not deployed yet`, SUPPORT_FAQS_UNAVAILABLE, 503);
    throw error;
  }
  return (data ?? []) as Row[];
}

export const supportFaqService = {
  /** The published questions, in order. Throws when they cannot be read: an old list would lie. */
  async getDriverFaqs(locale: AssistantLocale): Promise<SupportFaq[]> {
    const { data, error } = await getSupabaseClient()
      .from('support_faqs')
      .select(`topic, question_${locale}, answer_${locale}`)
      .eq('audience', 'driver')
      .eq('is_active', true)
      .order('sort_order')
      .order('topic');
    if (error) {
      if (error.code === 'PGRST205' || error.code === '42P01') throw new AppError('support_faqs is not deployed yet', SUPPORT_FAQS_UNAVAILABLE, 503);
      if (isPostgrestTransportError(error)) throw new NetworkError();
      throw error;
    }
    return ((data ?? []) as unknown as Array<Record<string, string>>).map((row) => ({
      topic: row.topic!, question: row[`question_${locale}`]!, answer: row[`answer_${locale}`]!,
    }));
  },

  /** Every topic, published or not, with who changed it last (the team of the panel). */
  list: () => listFrom<PanelSupportFaq>('admin_support_faqs'),

  /** Every text the question has had, the newest first, with who wrote it. */
  history: (topic: string) => listFrom<SupportFaqVersion>('admin_support_faq_history', { p_audience: 'driver', p_topic: topic }),

  /**
   * Saves a whole topic over the revision the editor was looking at; 0 creates it. If somebody saved
   * in between it throws an AppError `faq_changed` and nothing is written.
   */
  async save(topic: string, revision: number, faq: SupportFaqDraft): Promise<number> {
    const result = await callOpsRpc('admin_save_support_faq', {
      p_audience: 'driver', p_topic: topic, p_expected_revision: revision, p_faq: faq,
    }, SUPPORT_FAQS_UNAVAILABLE);
    return result.revision as number;
  },
};
