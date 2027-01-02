import { describe, expect, it } from 'vitest';
import { addChatMessage, chatMessageKey, pendingChatBubble, settlePendingBubble, withPendingBubbles } from '../rideChat';

type Row = { id: string; sender_id: string; client_key?: string | null; body?: string };
const bubble: Row = { id: 'local-1', sender_id: 'me' };
const row: Row = { id: 'row-1', sender_id: 'me', client_key: 'local-1' };
const other: Row = { id: 'row-0', sender_id: 'them' };

describe('addChatMessage (TG-461)', () => {
  it('puts the saved row in the place of its bubble', () => {
    expect(addChatMessage([bubble, other], row)).toEqual([row, other]);
  });
  it('returns the same list for a message already there', () => {
    const list = [other, row];
    expect(addChatMessage(list, { ...row })).toBe(list);
  });
  it('a stand-in never replaces the saved row, and the row replaces the stand-in', () => {
    const standIn: Row = { id: 'local-1', sender_id: 'me', client_key: 'local-1' };
    const list = [row];
    expect(addChatMessage(list, standIn)).toBe(list);
    expect(addChatMessage([standIn], row)).toEqual([row]);
  });
  it('a key repeated by the other person does not hide their message', () => {
    const theirs: Row = { id: 'row-2', sender_id: 'them', client_key: 'local-1' };
    expect(addChatMessage([row], theirs)).toEqual([row, theirs]);
    expect(addChatMessage([bubble], theirs)).toEqual([bubble, theirs]);
  });
  it('appends messages without a key', () => {
    const second: Row = { id: 'row-3', sender_id: 'them', client_key: null };
    expect(addChatMessage([other], second)).toEqual([other, second]);
  });
});

describe('chatMessageKey', () => {
  it('is the same for a bubble and for its saved row, and another one for every other message', () => {
    const waits = pendingChatBubble({ localId: 'local-1', rideId: 'ride', senderId: 'me', body: 'Ya llego', queuedAt: 0 });
    expect(chatMessageKey(row)).toBe(chatMessageKey(waits));
    const keys = [row, other, { ...row, id: 'row-2', client_key: 'local-2' }, { ...row, id: 'row-3', sender_id: 'them' }, { ...other, id: 'row-4', client_key: null }].map(chatMessageKey);
    expect(new Set(keys).size).toBe(5);
  });
});

describe('the bubbles of messages that wait (TG-471)', () => {
  const waits = pendingChatBubble({ localId: 'local-1', rideId: 'ride', senderId: 'me', body: 'Ya llego', queuedAt: 0 });
  const saved = { id: 'row-1', sender_id: 'me', ride_id: 'ride', client_key: 'local-1' };

  it('draws a queued message as a pending bubble', () => {
    expect(waits).toEqual({
      id: 'local-1', client_key: 'local-1', ride_id: 'ride', sender_id: 'me', body: 'Ya llego',
      created_at: '1970-01-01T00:00:00.000Z', read_at: null, _pending: true,
    });
  });
  it('the saved message takes the place of its bubble', () => {
    expect(settlePendingBubble<{ id: string; sender_id: string }>([waits, other], 'local-1', saved)).toEqual([saved, other]);
  });
  it('the saved message without its key takes the place too, and is not repeated when it came first', () => {
    const noKey = { id: 'row-1', sender_id: 'me' };
    expect(settlePendingBubble<{ id: string; sender_id: string }>([waits, other], 'local-1', noKey)).toEqual([noKey, other]);
    expect(settlePendingBubble<{ id: string; sender_id: string }>([waits, noKey], 'local-1', noKey)).toEqual([noKey]);
    expect(settlePendingBubble<{ id: string; sender_id: string }>([other], 'local-1', noKey)).toEqual([other, noKey]);
  });
  it('a message saved but not read back keeps its place until the row comes', () => {
    const standIn = { id: 'local-1', sender_id: 'me', client_key: 'local-1' };
    const shown = settlePendingBubble<Row>([waits, other], 'local-1', standIn);
    expect(shown).toEqual([standIn, other]);
    expect(addChatMessage(shown, row)).toEqual([row, other]);
  });
  it('loading the thread keeps the bubbles of this ride and this account', () => {
    const theirs = { ...waits, id: 'local-2', client_key: 'local-2', sender_id: 'them' };
    const elsewhere = { ...waits, id: 'local-3', client_key: 'local-3', ride_id: 'ride-2' };
    const first = { id: 'row-0', sender_id: 'them', ride_id: 'ride' };
    type T = { id: string; sender_id: string; ride_id: string };
    expect(withPendingBubbles<T>([first], [waits, theirs, elsewhere], 'ride', 'me')).toEqual([first, waits]);
    // Saved while an older copy of the thread was on its way.
    expect(withPendingBubbles<T>([first], [saved], 'ride', 'me')).toEqual([first, saved]);
    // The server already has it: the row, once.
    expect(withPendingBubbles<T>([first, saved], [waits], 'ride', 'me')).toEqual([first, saved]);
  });
});
