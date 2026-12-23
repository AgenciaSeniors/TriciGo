import { describe, expect, it } from 'vitest';
import { addChatMessage } from '../rideChat';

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
