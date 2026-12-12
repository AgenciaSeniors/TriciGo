import { describe, expect, it } from 'vitest';
import { ownMessageStatus } from '../chatMessageStatus';

describe('ownMessageStatus (TG-91)', () => {
  it('a message waiting for the network is queued, not sent', () => {
    expect(ownMessageStatus({ _pending: true, read_at: null })).toBe('queued');
  });

  it('a message the server has is sent, and read once the driver opened the chat', () => {
    expect(ownMessageStatus({ read_at: null })).toBe('sent');
    expect(ownMessageStatus({ read_at: '2026-12-06T20:00:00Z' })).toBe('read');
  });
});
