import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@tricigo/types';
import { createChatQueue, type QueuedChatMessage } from '../chatQueue';
import { chatService } from '../services/chat.service';
import { AppError } from '../errors';

const ME = '11111111-1111-4111-8111-111111111461';
const OTHER = '22222222-2222-4222-8222-222222222461';

function item(localId: string, senderId = ME): QueuedChatMessage {
  return { localId, rideId: 'ride', senderId, body: localId, attemptCount: 1, queuedAt: 1 };
}

/** The device's storage; `failReads` / `failWrites` make that many next calls fail. */
function device(initial: QueuedChatMessage[] = []) {
  const d = {
    raw: JSON.stringify(initial) as string | null,
    failReads: 0,
    failWrites: 0,
    read: async () => {
      if (d.failReads > 0) { d.failReads--; throw new Error('read failed'); }
      return d.raw;
    },
    write: async (raw: string) => {
      if (d.failWrites > 0) { d.failWrites--; throw new Error('disk full'); }
      d.raw = raw;
    },
    ids: () => (JSON.parse(d.raw ?? '[]') as QueuedChatMessage[]).map((m) => m.localId),
  };
  return d;
}

const send = vi.spyOn(chatService, 'sendMessage');
const sentKeys = () => send.mock.calls.map((call) => call[3]);

beforeEach(() => {
  send.mockReset();
  send.mockImplementation(async (ride_id, sender_id, body, client_key) =>
    ({ id: `row-${client_key}`, ride_id, sender_id, body, client_key, created_at: '' }) as ChatMessage);
});

describe('chat queue: a storage failure loses nothing (TG-461)', () => {
  it('one failed read during enqueue keeps what was waiting and stores the new message', async () => {
    const d = device([item('waiting')]);
    const queue = createChatQueue(d, () => ME);
    d.failReads = 1;
    await queue.enqueue(item('new'));
    expect(d.ids()).toEqual(['waiting', 'new']);
  });

  it('reads that keep failing never write, and the message still goes out', async () => {
    const d = device([item('waiting')]);
    const queue = createChatQueue(d, () => ME);
    d.failReads = Infinity;
    await queue.enqueue(item('new'));
    expect(d.ids()).toEqual(['waiting']);

    await queue.drain();
    expect(sentKeys()).toEqual(['new']);
    expect(d.ids()).toEqual(['waiting']);

    d.failReads = 0;
    await queue.drain();
    expect(sentKeys()).toEqual(['new', 'waiting']);
    expect(d.ids()).toEqual([]);
  });

  it('a failed read while removing a sent message keeps the others and does not send it again', async () => {
    const d = device([item('first'), item('second')]);
    const queue = createChatQueue(d, () => ME);
    send.mockImplementationOnce(async () => { d.failReads = 1; return { id: 'row-first' } as ChatMessage; });
    send.mockRejectedValueOnce(new Error('offline'));
    await queue.drain();
    expect(d.ids()).toEqual(['second']);

    await queue.drain();
    expect(sentKeys()).toEqual(['first', 'second', 'second']);
    expect(d.ids()).toEqual([]);
  });

  it('a removal that could not be stored is not sent again by the next notice', async () => {
    const d = device([item('first')]);
    const queue = createChatQueue(d, () => ME);
    d.failWrites = Infinity;
    await queue.drain();
    expect(d.ids()).toEqual(['first']);
    await queue.drain();
    expect(sentKeys()).toEqual(['first']);

    d.failWrites = 0;
    await queue.enqueue(item('later'));
    expect(d.ids()).toEqual(['later']);
  });

  it('a message that could not be written is sent once and does not come back', async () => {
    const d = device([item('waiting')]);
    const queue = createChatQueue(d, () => ME);
    d.failWrites = 2;
    await queue.enqueue(item('new'));
    expect(d.ids()).toEqual(['waiting']);
    await queue.drain();
    await queue.drain();
    expect(sentKeys()).toEqual(['waiting', 'new']);
    expect(d.ids()).toEqual([]);
  });

  it('starts over when the stored text is not a queue', async () => {
    const d = device();
    d.raw = '{"broken';
    const queue = createChatQueue(d, () => ME);
    await queue.enqueue(item('new'));
    expect(d.ids()).toEqual(['new']);
  });
});

describe('chat queue: the key and the account (TG-461)', () => {
  it('sends every attempt of a message under the same key', async () => {
    const d = device([item('first')]);
    const queue = createChatQueue(d, () => ME);
    send.mockRejectedValueOnce(new Error('answer lost'));
    await queue.drain();
    await queue.drain();
    expect(sentKeys()).toEqual(['first', 'first']);
    expect(d.ids()).toEqual([]);
  });

  it('leaves the messages of another account waiting for it', async () => {
    const d = device([item('theirs', OTHER), item('mine')]);
    let user: string | null = ME;
    const queue = createChatQueue(d, () => user);
    d.failReads = 1;
    await queue.enqueue(item('mine-too'));
    await queue.drain();
    expect(sentKeys()).toEqual(['mine', 'mine-too']);
    expect(JSON.parse(d.raw!)).toEqual([item('theirs', OTHER)]);

    user = null;
    await queue.drain();
    expect(send).toHaveBeenCalledTimes(2);
    user = OTHER;
    await queue.drain();
    expect(sentKeys()).toEqual(['mine', 'mine-too', 'theirs']);
  });

  it('an answer "chat closed" after the account changed does not drop the message', async () => {
    const d = device([item('mine'), item('mine-too')]);
    let user = ME;
    const queue = createChatQueue(d, () => user);
    send.mockImplementationOnce(async () => { user = OTHER; throw new AppError('closed', 'CHAT_CLOSED'); });
    await queue.drain();
    expect(send).toHaveBeenCalledTimes(1);
    expect(d.ids()).toEqual(['mine', 'mine-too']);
  });

  it('tells the open chat about each message saved or dropped, until it leaves', async () => {
    const d = device([item('saved'), item('closed')]);
    const queue = createChatQueue(d, () => ME);
    const seen: [string, string | null][] = [];
    const stop = queue.observe((m, message) => seen.push([m.localId, message?.id ?? null]));
    send.mockImplementationOnce(async () => ({ id: 'row' }) as ChatMessage);
    send.mockRejectedValueOnce(new AppError('closed', 'CHAT_CLOSED'));
    await queue.drain();
    expect(seen).toEqual([['saved', 'row'], ['closed', null]]);
    expect(d.ids()).toEqual([]);
    stop();
    await queue.enqueue(item('later'));
    await queue.drain();
    expect(seen).toHaveLength(2);
  });
});
