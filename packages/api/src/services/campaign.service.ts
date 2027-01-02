// ============================================================
// Campaigns (00649). The panel only creates the row; the Edge Function send-campaign sends it,
// right away (sendNow) or when the cron job finds it due.
// ============================================================

import { getSupabaseClient } from '../client';
import { AppError } from '../errors';

export type CampaignChannel = 'push' | 'email' | 'both';
export type CampaignAudience = 'customer' | 'driver';
export type CampaignSegment =
  | 'new_users'
  | 'power_users'
  | 'inactive'
  | 'all'
  | 'by_city'
  // 00707, passengers only: a driver campaign of these reaches nobody.
  | 'never_rode'
  | 'missed_ride'
  | 'lapsed'
  // 00798, passengers only: the province of their last pickup.
  | 'by_province';

/** Segments that exist only for passengers (00707, 00798). */
export const PASSENGER_ONLY_SEGMENTS: readonly CampaignSegment[] = ['never_rode', 'missed_ride', 'lapsed', 'by_province'];

/** Passengers without a request, or whose last pickup is outside the 16 provinces (00798). */
export const PICKUP_PROVINCE_UNKNOWN = 'unknown';

/** The segments admin_segment_counts counts (by_province needs one: segmentUsers gives its total). */
export type SegmentCountKey = 'new_users' | 'power_users' | 'inactive' | 'never_rode' | 'missed_ride' | 'lapsed';

/** One passenger of a segment, as admin_segment_users (00707) returns it. */
export interface SegmentUser {
  id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  rides_count: number;
  last_ride_at: string | null;
  /** ISO code of the province of their last pickup (CU-03 is La Habana), or PICKUP_PROVINCE_UNKNOWN. */
  last_pickup_province: string | null;
  /** null: never asked about marketing messages (00618). */
  marketing_opt_in: boolean | null;
}

export interface SegmentPage {
  users: SegmentUser[];
  /** How many people the whole segment has. */
  total: number;
}

/** PostgREST's cap on a set, and admin_segment_users' cap on p_limit. */
const SEGMENT_EXPORT_PAGE = 1000;

function segmentError(error: { code?: string; message: string; details?: string | null }): Error {
  if (error.details === 'segments_forbidden') {
    // 400, not 403: getErrorMessage turns 401/403 into "session expired".
    return new AppError(error.message, 'SEGMENTS_FORBIDDEN', 400);
  }
  if (error.details === 'segment_unknown') {
    return new AppError(error.message, 'SEGMENT_UNKNOWN', 400);
  }
  if (error.details === 'province_unknown') {
    return new AppError(error.message, 'PROVINCE_UNKNOWN', 400);
  }
  if (error.code === 'PGRST202') {
    return new AppError('Los segmentos todavía no están disponibles. Intenta de nuevo más tarde.', 'SEGMENTS_UNAVAILABLE', 503);
  }
  return error as Error;
}

type SegmentRow = SegmentUser & { total_count: number };

export interface NewCampaign {
  name: string;
  audienceRole: CampaignAudience;
  /** 'by_city' reached nobody (users.city_id is empty) and is not offered any more: 'by_province'. */
  segmentType: Exclude<CampaignSegment, 'by_city'>;
  /** by_province only: an ISO code or PICKUP_PROVINCE_UNKNOWN. */
  segmentProvince: string | null;
  title: string;
  body: string;
  promoCodeId: string | null;
  channel: CampaignChannel;
  /** UTC ISO instant; null sends as soon as possible. */
  scheduledAt: string | null;
}

export interface CampaignChannelResult {
  channel: 'push' | 'email';
  ok: boolean;
  sent: number;
  error?: string;
}

export interface CampaignSendResult {
  id: string;
  status: 'sent' | 'failed';
  recipient_count: number;
  push_sent: number;
  email_sent: number;
  sent_count: number;
  last_error: string | null;
  /**
   * false when the result could not be written to the campaign row (the stuck-send sweep had
   * already marked it failed, or the write failed twice): the row then does not show what was
   * sent. Absent from a send-campaign deployed before the field existed.
   */
  recorded?: boolean;
  channels: CampaignChannelResult[];
}

export const campaignService = {
  /** Inserts the campaign. Status, counters and created_by are set by the server. */
  async create(input: NewCampaign): Promise<string> {
    const { data, error } = await getSupabaseClient()
      .from('campaigns')
      .insert({
        name: input.name,
        audience_role: input.audienceRole,
        segment_type: input.segmentType,
        ...(input.segmentType === 'by_province' ? { segment_province: input.segmentProvince } : {}),
        message_title: input.title,
        message_body: input.body,
        promo_code_id: input.promoCodeId,
        channel: input.channel,
        scheduled_at: input.scheduledAt,
      })
      .select('id')
      .single();
    if (error) throw error;
    return (data as { id: string }).id;
  },

  /** Sends a saved campaign now. 409 (already taken by the cron, or not scheduled) → CAMPAIGN_NOT_CLAIMABLE. */
  async sendNow(campaignId: string): Promise<CampaignSendResult> {
    const { data, error } = await getSupabaseClient().functions.invoke('send-campaign', {
      body: { campaign_id: campaignId },
    });
    if (error) {
      const context = (error as { context?: unknown }).context;
      if (context instanceof Response && context.status === 409) {
        const body = (await context.json().catch(() => ({}))) as { status?: string | null };
        throw new AppError('La campaña ya se está enviando o ya no está programada.', 'CAMPAIGN_NOT_CLAIMABLE', 409, {
          status: body.status ?? null,
        });
      }
      throw error;
    }
    return data as CampaignSendResult;
  },

  /** 'cancelled', or the status that prevented it ('sending', 'sent', …), or 'not_found'. */
  async cancel(campaignId: string): Promise<string> {
    const { data, error } = await getSupabaseClient().rpc('cancel_campaign', { p_campaign_id: campaignId });
    if (error) {
      if ((error as { details?: string }).details === 'campaign_cancel_forbidden') {
        // 400, not 403: getErrorMessage turns 401/403 into "session expired".
        throw new AppError(error.message, 'CAMPAIGN_CANCEL_FORBIDDEN', 400);
      }
      throw error;
    }
    return data as string;
  },

  /** How many passengers each segment reaches today (00707). */
  async segmentCounts(): Promise<Record<SegmentCountKey, number>> {
    const { data, error } = await getSupabaseClient().rpc('admin_segment_counts');
    if (error) throw segmentError(error);
    return data as Record<SegmentCountKey, number>;
  },

  /**
   * How many people a campaign of this segment and audience would reach now (00735, the same
   * function send-campaign reads). Before that migration it counts passengers through the Segments
   * page RPC; drivers have no count there: null.
   */
  async audienceCount(
    segment: CampaignSegment,
    audience: CampaignAudience,
    province: string | null = null,
  ): Promise<number | null> {
    const { data, error } = await getSupabaseClient().rpc('admin_campaign_audience_count', {
      p_segment: segment,
      p_audience: audience,
      ...(province ? { p_province: province } : {}),
    });
    if (!error) return data as number;
    if (error.code !== 'PGRST202') throw segmentError(error);
    if (audience !== 'customer') return null;
    return (await campaignService.segmentUsers(segment, { province, limit: 1 })).total;
  },

  /** One page of the passengers of a segment, newest account first (00707). */
  async segmentUsers(
    segment: CampaignSegment,
    options: { province?: string | null; limit?: number; offset?: number } = {},
  ): Promise<SegmentPage> {
    const { data, error } = await getSupabaseClient().rpc('admin_segment_users', {
      p_segment: segment,
      p_limit: options.limit ?? 20,
      p_offset: options.offset ?? 0,
      ...(options.province ? { p_province: options.province } : {}),
    });
    if (error) throw segmentError(error);
    const rows = (data ?? []) as SegmentRow[];
    return {
      users: rows.map(({ total_count: _total, ...user }) => user),
      total: rows[0]?.total_count ?? 0,
    };
  },

  /** Every passenger of a segment, for the CSV export: pages of 1000 until a short one. */
  async exportSegment(segment: CampaignSegment, province: string | null = null): Promise<SegmentUser[]> {
    const byId = new Map<string, SegmentUser>();
    for (let offset = 0; ; offset += SEGMENT_EXPORT_PAGE) {
      const page = await campaignService.segmentUsers(segment, { province, limit: SEGMENT_EXPORT_PAGE, offset });
      for (const user of page.users) byId.set(user.id, user);
      if (page.users.length < SEGMENT_EXPORT_PAGE) break;
    }
    return [...byId.values()];
  },
};
