import { beforeEach, expect, it, vi } from 'vitest';
const rpc = vi.fn();
const select = vi.fn();
const inIds = vi.fn();
vi.mock('../../client', () => ({ getSupabaseClient: () => ({ rpc, from: (table: string) => {
  expect(table).toBe('users'); return { select };
} }) }));
import { poiService } from '../poi.service';
beforeEach(() => { vi.resetAllMocks(); select.mockReturnValue({ in: inIds }); inIds.mockResolvedValue({ data: [], error: null }); });
it('keeps the list contract and batches unique public account ids', async () => {
  rpc.mockResolvedValue({ data: [{ id: 's1', submitted_by: 'u' }, { id: 's2', submitted_by: 'u' }, { id: 's3', submitted_by: 'v' }], error: null });
  inIds.mockResolvedValue({ data: [{ id: 'u', full_name: 'Test' }], error: null });
  const result = await poiService.listSubmissions('all');
  expect(rpc).toHaveBeenCalledWith('list_poi_submissions', { p_status: 'all', p_limit: 100, p_offset: 0 });
  expect(select).toHaveBeenCalledWith('id,full_name,phone,email,role');
  expect(inIds).toHaveBeenCalledOnce(); expect(inIds).toHaveBeenCalledWith('id', ['u', 'v']);
  expect(result[0]).toMatchObject({ person: { id: 'u', full_name: 'Test' }, attributionUnavailable: false });
  expect(result[2]).toMatchObject({ person: null, attributionUnavailable: true });
});
it.each(['reply', 'reject'])('isolates an attribution %s failure', async mode => {
  rpc.mockResolvedValue({ data: [{ id: 's', submitted_by: 'u' }], error: null });
  if (mode === 'reply') inIds.mockResolvedValue({ data: null, error: new Error('denied') });
  else inIds.mockRejectedValue(new Error('transport'));
  expect(await poiService.listSubmissions('pending')).toMatchObject([{ id: 's', person: null, attributionUnavailable: true }]);
});
it('skips an empty batch and preserves RPC failure', async () => {
  rpc.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({ data: null, error: new Error('missing rpc') });
  expect(await poiService.listSubmissions('pending')).toEqual([]); expect(select).not.toHaveBeenCalled();
  await expect(poiService.listSubmissions('pending')).rejects.toThrow('missing rpc');
});
