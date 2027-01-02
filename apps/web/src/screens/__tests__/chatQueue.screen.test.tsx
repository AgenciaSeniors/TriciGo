import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AppError, chatService, getSupabaseClient } from '@tricigo/api';
import { flush, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { useChat } from '@/hooks/useChat';
import { ChatOutbox } from '@/components/ChatOutbox';

vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: { id: '11111111-1111-4111-8111-111111111402' } }) }));

// One entry per message, as createChatQueue stores them.
function saveQueue(queue: QueueItem[]) {
  for (const m of queue) localStorage.setItem(`${QUEUE_KEY}:${m.senderId}:${m.rideId}:${m.localId}`, JSON.stringify(m));
}
function loadQueue(): QueueItem[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(`${QUEUE_KEY}:`))
    .map((key) => JSON.parse(localStorage.getItem(key)!) as QueueItem)
    .sort((x, y) => x.queuedAt - y.queuedAt || x.localId.localeCompare(y.localId));
}
async function reconnect(count = 1) {
  for (let i = 0; i < count; i++) window.dispatchEvent(new Event('online'));
}

const RIDE_ID = '33333333-3333-4333-8333-333333333402';
const USER_ID = '11111111-1111-4111-8111-111111111402';
const QUEUE_KEY = 'tricigo_chat_outgoing_queue';

interface QueueItem {
  localId: string;
  rideId: string;
  senderId: string;
  body: string;
  queuedAt: number;
}

function item(localId = 'local-first', rideId = RIDE_ID): QueueItem {
  return { localId, rideId, senderId: USER_ID, body: localId, queuedAt: 1 };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

let answer: (req: FakeRequest) => Response | Promise<Response>;
let sent: string[];
let sendSpy: MockInstance<typeof chatService.sendMessage>;

function success(req: FakeRequest) {
  const body = req.body as { ride_id: string; sender_id: string; body: string };
  return json({
    ...body,
    id: `77777777-7777-4777-8777-${String(sent.length).padStart(12, '0')}`,
    created_at: new Date().toISOString(),
    read_at: null,
  }, { status: 201 });
}

/** The site's layout mounts it: it sends the queue. */
let outbox: Awaited<ReturnType<typeof renderScreen>>;

function Probe({ rideId = RIDE_ID }: { rideId?: string }) {
  const { messages } = useChat(rideId, USER_ID);
  return <div data-testid="thread">{messages.map((m) => m.body).join(',')}</div>;
}

beforeEach(async () => {
  localStorage.clear();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  sent = [];
  answer = success;
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/ride_messages', (req) => {
    if (req.method !== 'POST') return restRowsResponse(req, []);
    sent.push((req.body as { body: string }).body);
    return answer(req);
  });
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  sendSpy = vi.spyOn(chatService, 'sendMessage');
  await backend.signIn({ id: USER_ID, phone: '+5350000402' });
  outbox = await renderScreen(ChatOutbox);
});

describe('chat queue drains once per connection burst (TG-402)', () => {
  it.each([1, 2])('sends once with %i mounted hook instances and three simultaneous notices', async (instances) => {
    for (let i = 0; i < instances; i++) await renderScreen(Probe);
    await saveQueue([item()]);
    const gate = deferred();
    answer = async (req) => { await gate.promise; return success(req); };

    const draining = reconnect(3);
    try {
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
    } finally {
      gate.resolve();
      await draining;
      await flush();
    }
    await vi.waitFor(async () => expect(await loadQueue()).toEqual([]));
    expect(sent).toEqual(['local-first']);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect([...document.querySelectorAll('[data-testid="thread"]')].map((el) => el.textContent))
      .toEqual(Array(instances).fill('local-first'));
  });

  it.each([1, 3])('retries once after %i notices arrive during a failed send', async (notices) => {
    await renderScreen(Probe);
    await saveQueue([item()]);
    const gate = deferred();
    let first = true;
    answer = async (req) => {
      if (!first) return success(req);
      first = false;
      await gate.promise;
      return json({ message: 'upstream unavailable' }, { status: 503 });
    };
    const draining = reconnect();
    try {
      await vi.waitFor(() => expect(sent).toEqual(['local-first']));
      await reconnect(notices);
    } finally {
      gate.resolve();
      await draining;
      await flush();
    }
    await vi.waitFor(async () => expect(await loadQueue()).toEqual([]));
    expect(sent).toEqual(['local-first', 'local-first']);
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });

  it('coalesces notices into one retry even when that retry also fails', async () => {
    await renderScreen(Probe);
    await saveQueue([item()]);
    const gate = deferred();
    answer = async () => {
      await gate.promise;
      return json({ message: 'upstream unavailable' }, { status: 503 });
    };
    const draining = reconnect();
    try {
      await vi.waitFor(() => expect(sent).toEqual(['local-first']));
      await reconnect(3);
    } finally {
      gate.resolve();
      await draining;
      await flush();
    }
    await vi.waitFor(async () => expect(await loadQueue()).toEqual([item()]));
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });

  it('does not retry a later item for a notice that preceded its attempt', async () => {
    await renderScreen(Probe);
    await saveQueue([item(), item('local-second')]);
    const gate = deferred();
    let first = true;
    answer = async (req) => {
      if ((req.body as { body: string }).body === 'local-second') {
        return json({ message: 'upstream unavailable' }, { status: 503 });
      }
      if (!first) return success(req);
      first = false;
      await gate.promise;
      return json({ message: 'upstream unavailable' }, { status: 503 });
    };
    const draining = reconnect();
    try {
      await vi.waitFor(() => expect(sent).toEqual(['local-first']));
      await reconnect();
    } finally {
      gate.resolve();
      await draining;
      await flush();
    }
    await vi.waitFor(async () => expect(await loadQueue()).toEqual([item('local-second')]));
    // The second one waits its turn behind the first (TG-471): tried once, after it.
    expect(sent).toEqual(['local-first', 'local-first', 'local-second']);
    expect(sendSpy).toHaveBeenCalledTimes(3);
  });

  it('leaves a transient failure queued without a newer notice and retries on the next notice', async () => {
    await renderScreen(Probe);
    await saveQueue([item()]);
    const gate = deferred();
    answer = async () => {
      await gate.promise;
      return json({ message: 'upstream unavailable' }, { status: 503 });
    };
    const draining = reconnect();
    try {
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
    } finally {
      gate.resolve();
      await draining;
      await flush();
    }
    await vi.waitFor(async () => expect(await loadQueue()).toEqual([item()]));
    expect(sendSpy).toHaveBeenCalledTimes(1);

    answer = success;
    await reconnect();
    await vi.waitFor(async () => expect(await loadQueue()).toEqual([]));
    await flush();
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });

  it('takes another pass for a message queued while the first send is in flight', async () => {
    await renderScreen(Probe);
    await saveQueue([item()]);
    const gate = deferred();
    answer = async (req) => { await gate.promise; return success(req); };
    const draining = reconnect();
    try {
      await vi.waitFor(() => expect(sent).toEqual(['local-first']));
      await saveQueue([...await loadQueue(), item('local-second')]);
    } finally {
      gate.resolve();
      await draining;
      await flush();
    }
    await vi.waitFor(async () => expect(await loadQueue()).toEqual([]));
    expect(sent).toEqual(['local-first', 'local-second']);
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });

  it('discards final send errors without retrying them', async () => {
    await renderScreen(Probe);
    await saveQueue([item()]);
    sendSpy.mockRejectedValueOnce(new AppError('closed', 'CHAT_CLOSED'));
    vi.spyOn(chatService, 'getChatState').mockResolvedValueOnce('over');
    await reconnect(3);
    await vi.waitFor(async () => expect(await loadQueue()).toEqual([]));
    await flush();
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it('sends a queued message for another ride without echoing it in the open thread', async () => {
    await renderScreen(Probe);
    await saveQueue([item('local-other', 'other-ride')]);
    await reconnect(3);
    await vi.waitFor(async () => expect(await loadQueue()).toEqual([]));
    await flush();
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="thread"]')?.textContent).toBe('');
  });
});

it('shares the drain between mount while online and an online event', async () => {
  await outbox.unmount();
  await saveQueue([item()]);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  const gate = deferred();
  answer = async (req) => { await gate.promise; return success(req); };
  await renderScreen(ChatOutbox);
  try {
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
    await reconnect();
  } finally {
    gate.resolve();
    await flush();
  }
  await vi.waitFor(() => expect(loadQueue()).toEqual([]));
  expect(sendSpy).toHaveBeenCalledTimes(1);
});

it('keeps the lock and updates the active hook when the drain owner unmounts', async () => {
  const first = await renderScreen(Probe);
  await saveQueue([item()]);
  const gate = deferred();
  answer = async (req) => { await gate.promise; return success(req); };
  await reconnect();
  try {
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
    await first.unmount();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    await renderScreen(Probe);
    await reconnect();
  } finally {
    gate.resolve();
    await flush();
  }
  await vi.waitFor(() => expect(loadQueue()).toEqual([]));
  expect(sendSpy).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[data-testid="thread"]')?.textContent).toBe('local-first');
});

// A server that saves a message once per sender and key (00811). `loseAnswer`
// saves the next message and drops the answer on the way back.
describe('a message is saved once and a failed read keeps the queue (TG-461)', () => {
  type Row = { id: string; ride_id: string; sender_id: string; body: string; client_key?: string | null; created_at: string; read_at: null };
  let rows: Row[];
  let loseAnswer: boolean;
  let hasColumn: boolean;
  let backend: ReturnType<typeof installFakeSupabase>;

  beforeEach(async () => {
    rows = [];
    loseAnswer = false;
    hasColumn = true;
    backend = installFakeSupabase();
    backend.onPath('/rest/v1/', emptyRestResponse);
    backend.onPath('/rest/v1/ride_messages', (req) => {
      if (req.method !== 'POST') return restRowsResponse(req, rows as never);
      const body = req.body as { ride_id: string; sender_id: string; body: string; client_key?: string };
      if (body.client_key && !hasColumn) {
        return json({ code: 'PGRST204', message: "Could not find the 'client_key' column of 'ride_messages' in the schema cache" }, { status: 400 });
      }
      if (body.client_key && rows.some((r) => r.sender_id === body.sender_id && r.client_key === body.client_key)) {
        return json({ code: '23505', message: 'duplicate key value violates unique constraint "ride_messages_sender_client_key"' }, { status: 409 });
      }
      const row: Row = { ...body, id: `77777777-7777-4777-8777-${String(rows.length).padStart(12, '0')}`, created_at: new Date().toISOString(), read_at: null };
      rows.push(row);
      if (loseAnswer) {
        loseAnswer = false;
        throw new TypeError('Network request failed');
      }
      return json(row, { status: 201 });
    });
    await backend.signIn({ id: USER_ID, phone: '+5350000402' });
  });

  function setup() {
    let chat!: ReturnType<typeof useChat>;
    function Chat() {
      chat = useChat(RIDE_ID, USER_ID);
      return <div data-testid="thread">{chat.messages.map((m) => `${m.id}:${m.body}`).join(',')}</div>;
    }
    return { Chat, chat: () => chat };
  }

  it('a message whose answer was lost is saved once and shown once', async () => {
    const { Chat, chat } = setup();
    await renderScreen(Chat);
    await flush();
    loseAnswer = true;
    await chat().sendMessage('hola');
    await flush();
    expect(rows).toHaveLength(1);
    expect(loadQueue().map((m) => m.body)).toEqual(['hola']);
    expect(chat().messages).toMatchObject([{ body: 'hola', _pending: true }]);

    // Realtime brings the saved row before the reconnection.
    const onMessage = vi.mocked(chatService.subscribeToMessages).mock.calls.at(-1)![1];
    onMessage(rows[0]!);
    await flush();
    expect(chat().messages.map((m) => m.id)).toEqual([rows[0]!.id]);

    await reconnect();
    await vi.waitFor(() => expect(loadQueue()).toEqual([]));
    await flush();
    expect(rows).toHaveLength(1);
    expect(chat().messages.map((m) => m.id)).toEqual([rows[0]!.id]);
  });

  it('a failed read or write while queueing keeps the waiting messages and the bubble', async () => {
    const { Chat, chat } = setup();
    await renderScreen(Chat);
    await flush();
    saveQueue([item('waiting')]);
    sendSpy.mockRejectedValue(new TypeError('Failed to fetch'));
    const readSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => { throw new Error('read failed'); });
    const writeSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('write failed'); });
    await chat().sendMessage('hola');
    readSpy.mockRestore();
    writeSpy.mockRestore();
    sendSpy.mockRestore();
    await flush();
    expect(loadQueue().map((m) => m.body)).toEqual(['waiting', 'hola']);
    expect(chat().messages).toMatchObject([{ body: 'hola', _pending: true }]);
  });

  it('sends without the key while the server has no column for it', async () => {
    const { Chat, chat } = setup();
    await renderScreen(Chat);
    await flush();
    hasColumn = false;
    await chat().sendMessage('hola');
    await flush();
    expect(rows.map((r) => [r.body, r.client_key])).toEqual([['hola', undefined]]);
    expect(loadQueue()).toEqual([]);
    expect(chat().messages.map((m) => m.id)).toEqual([rows[0]!.id]);
  });

  it('does not send what another account left waiting in this browser', async () => {
    await renderScreen(Probe);
    const theirs = { ...item('theirs'), senderId: '22222222-2222-4222-8222-222222222402' };
    saveQueue([theirs, item('mine')]);
    await reconnect();
    await vi.waitFor(() => expect(rows.map((r) => r.body)).toEqual(['mine']));
    await flush();
    expect(loadQueue()).toEqual([theirs]);
  });

  it('sends the list an older version stored, and removes it', async () => {
    await renderScreen(Probe);
    localStorage.setItem(QUEUE_KEY, JSON.stringify([{ ...item('old-1'), attemptCount: 3 }, { ...item('old-2'), attemptCount: 1 }]));
    await reconnect();
    await vi.waitFor(() => expect(rows.map((r) => r.body)).toEqual(['old-1', 'old-2']));
    await vi.waitFor(async () => expect(await loadQueue()).toEqual([]));
    expect(localStorage.getItem(QUEUE_KEY)).toBeNull();
  });

  it('signed out, keeps the message and sends nothing until that account is back', async () => {
    await renderScreen(Probe);
    saveQueue([item('mine')]);
    await getSupabaseClient().auth.signOut({ scope: 'local' });
    await reconnect();
    await flush();
    expect(sendSpy).not.toHaveBeenCalled();
    expect(loadQueue()).toEqual([item('mine')]);

    await backend.signIn({ id: USER_ID, phone: '+5350000402' });
    await reconnect();
    await vi.waitFor(() => expect(rows.map((r) => r.body)).toEqual(['mine']));
  });

  it('a direct send answered "chat closed" after signing out stays queued', async () => {
    const { Chat, chat } = setup();
    await renderScreen(Chat);
    await flush();
    sendSpy.mockImplementationOnce(async () => {
      await getSupabaseClient().auth.signOut({ scope: 'local' });
      throw new AppError('closed', 'CHAT_CLOSED');
    });
    await chat().sendMessage('hola');
    await flush();
    expect(loadQueue().map((m) => m.body)).toEqual(['hola']);
    expect(chat().messages).toMatchObject([{ body: 'hola', _pending: true }]);
  });
});
