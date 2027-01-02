import { describe, expect, it } from 'vitest';
import { shouldRefreshRideChatStatus } from '../rideChat';

describe('shouldRefreshRideChatStatus', () => {
  it('keeps reading while the status is unknown', () => {
    expect(shouldRefreshRideChatStatus(null)).toBe(true);
    expect(shouldRefreshRideChatStatus(undefined)).toBe(true);
  });

  it('keeps reading while the chat is open', () => {
    expect(shouldRefreshRideChatStatus('accepted')).toBe(true);
    expect(shouldRefreshRideChatStatus('in_progress')).toBe(true);
  });

  it('stops once the ride is closed', () => {
    for (const status of ['completed', 'canceled', 'disputed']) expect(shouldRefreshRideChatStatus(status)).toBe(false);
  });
});
