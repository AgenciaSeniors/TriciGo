// ============================================================
// TriciGo — the questions of Help, of each app (TG-32, 00800; the passengers', 00886)
// The apps read the published ones; the panel edits them in the three languages.
// ============================================================

import type { AssistantAudience, AssistantLocale, PanelSupportFaq, SupportFaq, SupportFaqDraft, SupportFaqVersion } from '@tricigo/types';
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

/** Why the questions could not be read. */
function unread(error: { code?: string }): Error {
  if (error.code === 'PGRST205' || error.code === '42P01' || isMissingRpc(error)) return new AppError('support_faqs is not deployed yet', SUPPORT_FAQS_UNAVAILABLE, 503);
  return isPostgrestTransportError(error) ? new NetworkError() : (error as Error);
}

export const supportFaqService = {
  /** The published questions of the drivers, in order. Throws when they cannot be read: an old list would lie. */
  async getDriverFaqs(locale: AssistantLocale): Promise<SupportFaq[]> {
    const { data, error } = await getSupabaseClient()
      .from('support_faqs')
      .select(`topic, question_${locale}, answer_${locale}`)
      .eq('audience', 'driver')
      .eq('is_active', true)
      .order('sort_order')
      .order('topic');
    if (error) throw unread(error);
    return ((data ?? []) as unknown as Array<Record<string, string>>).map((row) => ({
      topic: row.topic!, question: row[`question_${locale}`]!, answer: row[`answer_${locale}`]!,
    }));
  },

  /**
   * The ones of the passengers, whose app has ten of its own. [] is that the team withdrew them all, and null that
   * there never were any: the table hides a withdrawn one, so a function of 00886 says which. Throws when they cannot be read.
   */
  async getRiderFaqs(locale: AssistantLocale): Promise<SupportFaq[] | null> {
    const { data, error } = await getSupabaseClient().rpc('get_rider_support_faqs', { p_locale: locale });
    if (error) throw unread(error);
    return (data ?? null) as SupportFaq[] | null;
  },

  /**
   * Every topic of one app, published or not, with who changed it last (the team of the panel). The drivers' come
   * from the function that was there before the passengers had any (00800), so this works before and after 00886.
   */
  list: async (audience: AssistantAudience = 'driver') => (await (audience === 'driver' ? listFrom<PanelSupportFaq>('admin_support_faqs')
    : listFrom<PanelSupportFaq>('admin_support_faqs_of', { p_audience: audience }))).filter((faq) => faq.audience === audience),

  /** Every text the question has had, the newest first, with who wrote it. */
  history: (topic: string, audience: AssistantAudience = 'driver') =>
    listFrom<SupportFaqVersion>('admin_support_faq_history', { p_audience: audience, p_topic: topic }),

  /**
   * Saves a whole topic over the revision the editor was looking at; 0 creates it. If somebody saved
   * in between it throws an AppError `faq_changed` and nothing is written.
   */
  async save(topic: string, revision: number, faq: SupportFaqDraft, audience: AssistantAudience = 'driver'): Promise<number> {
    const result = await callOpsRpc('admin_save_support_faq', {
      p_audience: audience, p_topic: topic, p_expected_revision: revision, p_faq: faq,
    }, SUPPORT_FAQS_UNAVAILABLE);
    return result.revision as number;
  },
};
