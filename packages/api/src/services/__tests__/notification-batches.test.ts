import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService, PushBatchError } from '../notification.service';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(), rpc: vi.fn(), insert: vi.fn(), range: vi.fn(),
  order: vi.fn(), eq: vi.fn(), not: vi.fn(), getUser: vi.fn(),
}));
let rows: Array<{ user_id: string }> = [];
let pageError: unknown = null;
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({
    rpc: mocks.rpc, functions: { invoke: mocks.invoke }, auth: { getUser: mocks.getUser },
    from: (table: string) => {
      if (table === 'notification_log') return { insert: mocks.insert };
      if (table !== 'user_devices') throw new Error(`Unexpected table: ${table}`);
      const query = {
        select: () => query,
        not: (...args: unknown[]) => { mocks.not(...args); return query; },
        eq: (...args: unknown[]) => { mocks.eq(...args); return query; },
        order: (...args: unknown[]) => { mocks.order(...args); return query; },
        range: (start: number, end: number) => {
          mocks.range(start, end);
          return Promise.resolve({ data: rows.slice(start, end + 1), error: pageError });
        },
        // Match PostgREST's limit for the old unpaginated query.
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({
          data: rows.slice(0, 1000), error: pageError,
        }).then(resolve),
      };
      return query;
    },
  }),
}));
const opts = { title: 'Title', body: 'Body' };
const idsFor = (count: number) => Array.from({ length: count }, (_, i) => `user-${i}`);
const senders = {
  broadcast: (ids: string[]) => {
    mocks.rpc.mockResolvedValue({ data: ids, error: null });
    return notificationService.broadcastToActiveUsers({ ...opts, contentType: 'blog', contentId: 'post-1' });
  },
  admin: (ids: string[]) => {
    rows = ids.map((user_id) => ({ user_id }));
    return notificationService.sendAdminPush('all', opts);
  },
  campaign: (ids: string[]) => notificationService.sendCampaignPush(ids, { ...opts, contentId: 'campaign-1' }),
};
beforeEach(() => {
  vi.resetAllMocks();
  rows = [];
  pageError = null;
  mocks.insert.mockResolvedValue({ error: null });
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'admin-1' } } });
  mocks.invoke.mockImplementation(async (_fn, { body }) => ({
    data: { sent: body.user_ids.length, failed: 0 }, error: null,
  }));
});
for (const [name, send] of Object.entries(senders)) {
  describe(`${name} push batches`, () => {
    it.each([
      [0, []], [1, [1]], [300, [300]], [301, [300, 1]], [701, [300, 300, 101]],
    ] as const)('sends %i ids in ordered batches of at most 300', async (count, sizes) => {
      const ids = idsFor(count);
      const result = await send(ids);
      const bodies = mocks.invoke.mock.calls.map(([fn, { body }]) => {
        expect(fn).toBe('send-push');
        expect(body).toMatchObject({ ...opts, category: name === 'broadcast' ? 'blog' : name === 'admin' ? 'announcement' : 'campaign' });
        if (name !== 'admin') expect(body.data).toEqual({
          deep_link: 'tricigo://home', content_type: name === 'broadcast' ? 'blog' : 'campaign',
          content_id: name === 'broadcast' ? 'post-1' : 'campaign-1',
        });
        return body;
      });
      expect(bodies.map((body) => body.user_ids.length)).toEqual(sizes);
      expect(bodies.flatMap((body) => body.user_ids)).toEqual(ids);
      expect(result).toEqual(name === 'broadcast' ? { targeted: count }
        : name === 'admin' ? { successCount: count, errorCount: 0 }
          : { sent: count, failed: 0, targeted: count });
    });
    it('waits for each batch before invoking the next', async () => {
      let finish!: (value: unknown) => void;
      const first = new Promise((resolve) => { finish = resolve; });
      let started!: () => void;
      const invoked = new Promise<void>((resolve) => { started = resolve; });
      mocks.invoke.mockImplementationOnce(() => { started(); return first; });
      const pending = send(idsFor(701));
      await invoked;
      expect(mocks.invoke).toHaveBeenCalledTimes(1);
      expect(mocks.insert).not.toHaveBeenCalled();
      finish({ data: { sent: 300, failed: 0 }, error: null });
      await pending;
      expect(mocks.invoke).toHaveBeenCalledTimes(3);
    });
    it.each(['response', 'throw'] as const)('stops without retries after a batch %s error and reports confirmed deliveries', async (kind) => {
      const cause = new Error('Unavailable');
      mocks.invoke.mockResolvedValueOnce({ data: { sent: 287, failed: 13 }, error: null });
      if (kind === 'response') mocks.invoke.mockResolvedValueOnce({ data: null, error: cause });
      else mocks.invoke.mockRejectedValueOnce(cause);
      const error = await send(idsFor(701)).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(PushBatchError);
      expect(error).toMatchObject({ sent: 287, targeted: 701, cause });
      expect((error as PushBatchError).cause).toBe(cause);
      expect(mocks.invoke).toHaveBeenCalledTimes(2);
      expect(mocks.invoke.mock.calls[1]![1].body.user_ids).toEqual(idsFor(701).slice(300, 600));
      expect(mocks.insert).not.toHaveBeenCalled();
    });
    it.each(['response', 'throw'] as const)('preserves the original first-batch %s error and its status', async (kind) => {
      const error = { status: 401, message: 'Unauthorized' };
      if (kind === 'response') mocks.invoke.mockResolvedValueOnce({ data: null, error });
      else mocks.invoke.mockRejectedValueOnce(error);
      await expect(send(idsFor(701))).rejects.toBe(error);
      expect(mocks.invoke).toHaveBeenCalledTimes(1);
      expect(mocks.insert).not.toHaveBeenCalled();
    });
  });
}
it.each(['admin', 'campaign'] as const)('%s sums sent and failed across all batches', async (name) => {
  mocks.invoke.mockResolvedValueOnce({ data: { sent: 290, failed: 10 }, error: null })
    .mockResolvedValueOnce({ data: { sent: 280, failed: 20 }, error: null })
    .mockResolvedValueOnce({ data: { sent: 99, failed: 2 }, error: null });
  expect(await senders[name](idsFor(701))).toEqual(name === 'admin' ? { successCount: 669, errorCount: 32 }
    : { sent: 669, failed: 32, targeted: 701 });
  if (name === 'admin') expect(mocks.insert).toHaveBeenCalledExactlyOnceWith({
    ...opts, target_type: 'all', target_user_id: null, sent_by: 'admin-1', sent_count: 669,
  });
  else expect(mocks.insert).not.toHaveBeenCalled();
});
it('does not duplicate the operator history row', async () => {
  mocks.invoke.mockResolvedValue({ data: { sent: 1, failed: 0, logged: true }, error: null });
  await expect(notificationService.sendAdminPush({ userId: 'user-1' }, opts)).resolves.toEqual({ successCount: 1, errorCount: 0 });
  expect(mocks.insert).not.toHaveBeenCalled();
});
it('skips the client log when any batch was logged, without stopping the send', async () => {
  mocks.invoke.mockResolvedValueOnce({ data: { sent: 300, failed: 0, logged: true }, error: null });
  await expect(senders.admin(idsFor(701))).resolves.toEqual({ successCount: 701, errorCount: 0 });
  expect(mocks.invoke).toHaveBeenCalledTimes(3);
  expect(mocks.insert).not.toHaveBeenCalled();
});
it.each(['all', 'customers', 'drivers'] as const)('paginates 1713 devices and deduplicates for %s counting and sending', async (group) => {
  // 1477 users, with 236 extra devices belonging to users on the first page.
  rows = [...idsFor(1477), ...idsFor(236)].map((user_id) => ({ user_id }));
  expect(await notificationService.countAdminPush(group)).toBe(1477);
  expect(mocks.range.mock.calls).toEqual([[0, 999], [1000, 1999]]);
  expect(mocks.order.mock.calls).toEqual([['id'], ['id']]);
  mocks.range.mockClear();
  await expect(notificationService.sendAdminPush(group, opts)).resolves.toEqual({ successCount: 1477, errorCount: 0 });
  expect(mocks.range.mock.calls).toEqual([[0, 999], [1000, 1999]]);
  expect(mocks.invoke.mock.calls.flatMap(([, { body }]) => body.user_ids)).toEqual(idsFor(1477));
  expect(mocks.not).toHaveBeenCalledWith('push_token', 'is', null);
  if (group !== 'all') expect(mocks.eq.mock.calls).toEqual(
    Array.from({ length: 4 }, () => ['users.role', group === 'customers' ? 'customer' : 'driver']),
  );
  else expect(mocks.eq).not.toHaveBeenCalled();
});
it('reads an empty last page after exactly 1000 devices', async () => {
  rows = idsFor(1000).map((user_id) => ({ user_id }));
  expect(await notificationService.countAdminPush('all')).toBe(1000);
  expect(mocks.range.mock.calls).toEqual([[0, 999], [1000, 1999]]);
});
it('does not send when audience lookup fails', async () => {
  pageError = new Error('Devices unavailable');
  await expect(notificationService.sendAdminPush('all', opts)).rejects.toThrow('Devices unavailable');
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it('counts the same active audience it sends to', async () => {
  mocks.rpc.mockResolvedValue({ data: idsFor(701), error: null });
  expect(await notificationService.countActiveUsers()).toBe(701);
  await expect(senders.broadcast(idsFor(701))).resolves.toEqual({ targeted: 701 });
  expect(mocks.rpc).toHaveBeenCalledWith('get_active_push_user_ids', { p_active_days: 30 });
  expect(mocks.invoke.mock.calls.flatMap(([, { body }]) => body.user_ids)).toEqual(idsFor(701));
});
