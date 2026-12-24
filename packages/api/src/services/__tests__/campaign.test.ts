import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRpc = vi.fn();
const mockInvoke = vi.fn();
const mockSingle = vi.fn();
const mockSelect = vi.fn(() => ({ single: mockSingle }));
const mockInsert = vi.fn(() => ({ select: mockSelect }));

vi.mock('../../client', () => ({
  getSupabaseClient: () => ({
    rpc: mockRpc,
    functions: { invoke: mockInvoke },
    from: () => ({ insert: mockInsert }),
  }),
}));

import { campaignService } from '../campaign.service';
import { AppError } from '../../errors';

const INPUT = {
  name: 'Lluvia', audienceRole: 'customer' as const, segmentType: 'all' as const, segmentProvince: null,
  title: 'Llueve', body: 'Pide tu triciclo', promoCodeId: null, channel: 'push' as const,
  scheduledAt: '2026-10-10T14:00:00.000Z',
};

describe('campaignService', () => {
  beforeEach(() => {
    mockRpc.mockReset();
    mockInvoke.mockReset();
    mockSingle.mockReset();
    mockInsert.mockClear();
  });

  it('create inserts the row without status, counters or created_by (the server sets them) and returns its id', async () => {
    mockSingle.mockResolvedValueOnce({ data: { id: 'c-1' }, error: null });
    await expect(campaignService.create(INPUT)).resolves.toBe('c-1');
    expect(mockInsert).toHaveBeenCalledWith({
      name: 'Lluvia', audience_role: 'customer', segment_type: 'all',
      message_title: 'Llueve', message_body: 'Pide tu triciclo', promo_code_id: null, channel: 'push',
      scheduled_at: '2026-10-10T14:00:00.000Z',
    });
  });

  it('create sends the province only for by_province: the other campaigns do not depend on its column (00798)', async () => {
    mockSingle.mockResolvedValue({ data: { id: 'c-1' }, error: null });
    await campaignService.create({ ...INPUT, segmentType: 'by_province', segmentProvince: 'CU-03' });
    expect(mockInsert).toHaveBeenLastCalledWith(expect.objectContaining({ segment_type: 'by_province', segment_province: 'CU-03' }));
    await campaignService.create({ ...INPUT, segmentProvince: 'CU-03' });
    expect(Object.keys((mockInsert.mock.lastCall as unknown as [object])[0])).not.toContain('segment_province');
  });

  it('create throws the database error', async () => {
    mockSingle.mockResolvedValueOnce({ data: null, error: { message: 'denied' } });
    await expect(campaignService.create(INPUT)).rejects.toMatchObject({ message: 'denied' });
  });

  it('sendNow calls send-campaign with the id and returns its result', async () => {
    const result = { id: 'c-1', status: 'sent', recipient_count: 3, push_sent: 3, email_sent: 0, sent_count: 3,
      last_error: null, channels: [{ channel: 'push', ok: true, sent: 3 }] };
    mockInvoke.mockResolvedValueOnce({ data: result, error: null });
    await expect(campaignService.sendNow('c-1')).resolves.toEqual(result);
    expect(mockInvoke).toHaveBeenCalledWith('send-campaign', { body: { campaign_id: 'c-1' } });
  });

  it('sendNow turns a 409 into CAMPAIGN_NOT_CLAIMABLE with the current status', async () => {
    const context = new Response(JSON.stringify({ error: 'not_claimable', status: 'sending' }), { status: 409 });
    mockInvoke.mockResolvedValueOnce({ data: null, error: Object.assign(new Error('409'), { context }) });
    const err = await campaignService.sendNow('c-1').catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: 'CAMPAIGN_NOT_CLAIMABLE', statusCode: 409, details: { status: 'sending' } });
  });

  it('sendNow throws any other error as is', async () => {
    const e = new Error('Failed to fetch');
    mockInvoke.mockResolvedValueOnce({ data: null, error: e });
    await expect(campaignService.sendNow('c-1')).rejects.toBe(e);
  });

  it('cancel returns what the RPC returns', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'cancelled', error: null });
    await expect(campaignService.cancel('c-1')).resolves.toBe('cancelled');
    expect(mockRpc).toHaveBeenCalledWith('cancel_campaign', { p_campaign_id: 'c-1' });
    mockRpc.mockResolvedValueOnce({ data: 'sending', error: null });
    await expect(campaignService.cancel('c-1')).resolves.toBe('sending');
  });

  it('cancel turns the forbidden error into CAMPAIGN_CANCEL_FORBIDDEN with the server message', async () => {
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'Solo puedes cancelar las campañas que creaste.', details: 'campaign_cancel_forbidden' },
    });
    const err = await campaignService.cancel('c-1').catch((e) => e);
    expect(err).toMatchObject({ code: 'CAMPAIGN_CANCEL_FORBIDDEN', statusCode: 400,
      message: 'Solo puedes cancelar las campañas que creaste.' });
  });
});

// One row as admin_segment_users (00707) returns it.
const row = (n: number, total: number) => ({
  id: `u-${n}`, full_name: `Persona ${n}`, phone: '+5355550100', email: null, rides_count: 0,
  last_ride_at: null, last_pickup_province: 'CU-03', marketing_opt_in: true, total_count: total,
});

describe('campaignService segments (00707)', () => {
  beforeEach(() => {
    mockRpc.mockReset();
  });

  it('segmentCounts returns the counts of the passenger segments', async () => {
    const counts = { new_users: 1, power_users: 2, inactive: 1902, never_rode: 1836, missed_ride: 97, lapsed: 8 };
    mockRpc.mockResolvedValueOnce({ data: counts, error: null });
    await expect(campaignService.segmentCounts()).resolves.toEqual(counts);
    expect(mockRpc).toHaveBeenCalledWith('admin_segment_counts');
  });

  it('audienceCount asks the server for the size of the list send-campaign uses (00735)', async () => {
    mockRpc.mockResolvedValueOnce({ data: 57, error: null });
    await expect(campaignService.audienceCount('all', 'driver')).resolves.toBe(57);
    expect(mockRpc).toHaveBeenLastCalledWith('admin_campaign_audience_count', { p_segment: 'all', p_audience: 'driver' });
    mockRpc.mockResolvedValueOnce({ data: 4, error: null });
    await expect(campaignService.audienceCount('by_province', 'customer', 'CU-15')).resolves.toBe(4);
    expect(mockRpc).toHaveBeenLastCalledWith('admin_campaign_audience_count', {
      p_segment: 'by_province', p_audience: 'customer', p_province: 'CU-15',
    });
  });

  it('audienceCount falls back only when the function is missing: a refusal is an error', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'No', details: 'segments_forbidden' } });
    await expect(campaignService.audienceCount('all', 'customer')).rejects.toMatchObject({ code: 'SEGMENTS_FORBIDDEN' });
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it('segmentUsers asks for one page and returns its rows and the segment total', async () => {
    mockRpc.mockResolvedValueOnce({ data: [row(1, 40), row(2, 40)], error: null });
    const page = await campaignService.segmentUsers('never_rode', { limit: 20, offset: 20 });
    expect(mockRpc).toHaveBeenCalledWith('admin_segment_users', {
      p_segment: 'never_rode', p_limit: 20, p_offset: 20,
    });
    expect(page.total).toBe(40);
    expect(page.users.map((u) => u.id)).toEqual(['u-1', 'u-2']);
    expect(page.users[0]).not.toHaveProperty('total_count');
  });

  it('segmentUsers passes the province for by_province, and an empty page has total 0', async () => {
    mockRpc.mockResolvedValueOnce({ data: [], error: null });
    await expect(campaignService.segmentUsers('by_province', { province: 'unknown' })).resolves.toEqual({ users: [], total: 0 });
    expect(mockRpc).toHaveBeenCalledWith('admin_segment_users', {
      p_segment: 'by_province', p_province: 'unknown', p_limit: 20, p_offset: 0,
    });
  });

  it('exportSegment reads pages of 1000 until a short one, and keeps each person once', async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => row(i, 1836));
    const page2 = [...Array.from({ length: 836 }, (_, i) => row(1000 + i, 1836)), row(999, 1836)];
    mockRpc
      .mockResolvedValueOnce({ data: page1, error: null })
      .mockResolvedValueOnce({ data: page2, error: null });
    const all = await campaignService.exportSegment('never_rode');
    expect(all).toHaveLength(1836);
    expect(new Set(all.map((u) => u.id)).size).toBe(1836);
    expect(mockRpc).toHaveBeenNthCalledWith(1, 'admin_segment_users',
      { p_segment: 'never_rode', p_limit: 1000, p_offset: 0 });
    expect(mockRpc).toHaveBeenNthCalledWith(2, 'admin_segment_users',
      { p_segment: 'never_rode', p_limit: 1000, p_offset: 1000 });
    expect(mockRpc).toHaveBeenCalledTimes(2);
  });

  it('exportSegment stops after one call when the segment fits in a page', async () => {
    mockRpc.mockResolvedValueOnce({ data: [row(1, 1)], error: null });
    await expect(campaignService.exportSegment('lapsed')).resolves.toHaveLength(1);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it('a segment error from the server becomes an AppError with its message (400, not 403)', async () => {
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'Solo un admin o el equipo de marketing puede ver los segmentos.', details: 'segments_forbidden' },
    });
    const err = await campaignService.segmentCounts().catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: 'SEGMENTS_FORBIDDEN', statusCode: 400,
      message: 'Solo un admin o el equipo de marketing puede ver los segmentos.' });
  });

  it('a code that is no province becomes PROVINCE_UNKNOWN with the server message', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'Esa provincia no existe.', details: 'province_unknown' } });
    await expect(campaignService.segmentUsers('by_province', { province: 'CU-02' }))
      .rejects.toMatchObject({ code: 'PROVINCE_UNKNOWN', statusCode: 400, message: 'Esa provincia no existe.' });
  });

  it('a missing RPC (00707 not applied) becomes SEGMENTS_UNAVAILABLE', async () => {
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.admin_segment_users', details: null },
    });
    const err = await campaignService.segmentUsers('never_rode').catch((e) => e);
    expect(err).toMatchObject({ code: 'SEGMENTS_UNAVAILABLE' });
  });
});
