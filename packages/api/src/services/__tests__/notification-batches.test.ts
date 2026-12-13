import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService, PushBatchError } from '../notification.service';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(), rpc: vi.fn(), insert: vi.fn(), limit: vi.fn(), gt: vi.fn(), select: vi.fn(),
  order: vi.fn(), eq: vi.fn(), not: vi.fn(), getUser: vi.fn(),
}));
let rows: Array<{ id: string; user_id: string }> = [];
let removeAfterFirstPage = false;
let pageError: unknown = null;
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({
    rpc: mocks.rpc, functions: { invoke: mocks.invoke }, auth: { getUser: mocks.getUser },
    from: (table: string) => {
      if (table === 'notification_log') return { insert: mocks.insert };
      if (table !== 'user_devices') throw new Error(`Unexpected table: ${table}`);
      let cursor: string | undefined;
      const readPage = (count: number) => {
        const data = rows.filter((row) => cursor === undefined || row.id > cursor).slice(0, count);
        if (removeAfterFirstPage) {
          rows.shift();
          removeAfterFirstPage = false;
        }
        return Promise.resolve({ data, error: pageError });
      };
      const query = {
        select: (...args: unknown[]) => { mocks.select(...args); return query; },
        gt: (column: string, value: string) => { mocks.gt(column, value); cursor = value; return query; },
        limit: (count: number) => { mocks.limit(count); return readPage(count); },
        not: (...args: unknown[]) => { mocks.not(...args); return query; },
        eq: (...args: unknown[]) => { mocks.eq(...args); return query; },
        order: (...args: unknown[]) => { mocks.order(...args); return query; },
      };
      return query;
    },
  }),
}));
const opts = { title: 'Title', body: 'Body' };
const idsFor = (count: number) => Array.from({ length: count }, (_, i) => `user-${i}`);
const deviceRows = (ids: string[]) => ids.map((user_id, i) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, user_id,
}));
const senders = {
  broadcast: (ids: string[]) => {
    mocks.rpc.mockResolvedValue({ data: ids, error: null });
    return notificationService.broadcastToActiveUsers({ ...opts, contentType: 'blog', contentId: 'post-1' });
  },
  admin: (ids: string[]) => {
    rows = deviceRows(ids);
    return notificationService.sendAdminPush('all', opts);
  },
  campaign: (ids: string[]) => notificationService.sendCampaignPush(ids, { ...opts, contentId: 'campaign-1' }),
};
beforeEach(() => {
  vi.resetAllMocks();
  rows = [];
  removeAfterFirstPage = false;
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
      if (name === 'admin') expect(mocks.insert).toHaveBeenCalledExactlyOnceWith({
        ...opts, target_type: 'all', target_user_id: null, sent_by: 'admin-1', sent_count: 287,
      });
      else expect(mocks.insert).not.toHaveBeenCalled();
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
it('logs confirmed deliveries when the second admin batch fails', async () => {
  const cause = new Error('HTTP 503');
  mocks.invoke.mockResolvedValueOnce({ data: { sent: 300, failed: 0 }, error: null })
    .mockResolvedValueOnce({ data: null, error: cause });

  await expect(senders.admin(idsFor(301))).rejects.toMatchObject({
    sent: 300, targeted: 301, cause, name: 'PushBatchError',
  });
  expect(mocks.invoke).toHaveBeenCalledTimes(2);
  expect(mocks.insert).toHaveBeenCalledExactlyOnceWith({
    ...opts, target_type: 'all', target_user_id: null, sent_by: 'admin-1', sent_count: 300,
  });
});
it.each(['response', 'throw'] as const)('preserves a partial-send error when logging fails with a %s error', async (kind) => {
  const cause = new Error('HTTP 503');
  const logError = new Error('History unavailable');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.invoke.mockResolvedValueOnce({ data: { sent: 300, failed: 0 }, error: null })
    .mockResolvedValueOnce({ data: null, error: cause });
  if (kind === 'response') mocks.insert.mockResolvedValueOnce({ error: logError });
  else mocks.insert.mockRejectedValueOnce(logError);

  try {
    const error = await senders.admin(idsFor(301)).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(PushBatchError);
    expect(error).toMatchObject({ sent: 300, cause });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[notification] sendAdminPush: failed to write notification_log:', logError.message,
    );
  } finally {
    warn.mockRestore();
  }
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
  rows = deviceRows([...idsFor(1477), ...idsFor(236)]);
  expect(await notificationService.countAdminPush(group)).toBe(1477);
  expect(mocks.limit.mock.calls).toEqual([[1000], [1000]]);
  expect(mocks.gt.mock.calls).toEqual([['id', '00000000-0000-4000-8000-000000000999']]);
  expect(mocks.order.mock.calls).toEqual([['id'], ['id']]);
  expect(mocks.select.mock.calls).toEqual([
    ['id, user_id, users!inner(role)'], ['id, user_id, users!inner(role)'],
  ]);
  mocks.limit.mockClear();
  mocks.gt.mockClear();
  await expect(notificationService.sendAdminPush(group, opts)).resolves.toEqual({ successCount: 1477, errorCount: 0 });
  expect(mocks.limit.mock.calls).toEqual([[1000], [1000]]);
  expect(mocks.gt.mock.calls).toEqual([['id', '00000000-0000-4000-8000-000000000999']]);
  expect(mocks.invoke.mock.calls.flatMap(([, { body }]) => body.user_ids)).toEqual(idsFor(1477));
  expect(mocks.not).toHaveBeenCalledWith('push_token', 'is', null);
  if (group !== 'all') expect(mocks.eq.mock.calls).toEqual(
    Array.from({ length: 4 }, () => ['users.role', group === 'customers' ? 'customer' : 'driver']),
  );
  else expect(mocks.eq).not.toHaveBeenCalled();
});
it('reads an empty last page after exactly 1000 devices', async () => {
  rows = deviceRows(idsFor(1000));
  expect(await notificationService.countAdminPush('all')).toBe(1000);
  expect(mocks.limit.mock.calls).toEqual([[1000], [1000]]);
  expect(mocks.gt.mock.calls).toEqual([['id', '00000000-0000-4000-8000-000000000999']]);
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

it('sends to the last recipient when an earlier device is deleted between pages', async () => {
  rows = deviceRows(idsFor(1001));
  removeAfterFirstPage = true;

  await notificationService.sendAdminPush('all', opts);

  const targeted = mocks.invoke.mock.calls.flatMap(([, { body }]) => body.user_ids);
  expect(rows).toHaveLength(1000);
  expect(targeted).toContain('user-1000');
  expect(targeted).toEqual(idsFor(1001));
});
