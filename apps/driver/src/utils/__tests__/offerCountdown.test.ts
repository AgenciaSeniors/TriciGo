import { describe, it, expect } from 'vitest';
import { offerDeadlineMs, offerSecondsLeft, offerElapsedFraction, OFFER_FALLBACK_WINDOW_MS } from '../offerCountdown';

const NOW = Date.parse('2026-11-28T12:00:00.000Z');
const at = (s: number) => new Date(NOW + s * 1000).toISOString();

describe('offerDeadlineMs', () => {
  it('is the server expiry when there is one', () => {
    expect(offerDeadlineMs(at(60), NOW)).toBe(NOW + 60_000);
  });
  it('falls back to 30 s from now without an expiry or with an unreadable one', () => {
    expect(offerDeadlineMs(undefined, NOW)).toBe(NOW + OFFER_FALLBACK_WINDOW_MS);
    expect(offerDeadlineMs('not a date', NOW)).toBe(NOW + OFFER_FALLBACK_WINDOW_MS);
  });
});

it('falls back for a null expiry', () => {
  expect(offerDeadlineMs(null, NOW)).toBe(NOW + 30_000);
});

describe('offerSecondsLeft', () => {
  it('rounds up and never goes below zero', () => {
    expect(offerSecondsLeft(NOW + 59_001, NOW)).toBe(60);
    expect(offerSecondsLeft(NOW + 1, NOW)).toBe(1);
    expect(offerSecondsLeft(NOW, NOW)).toBe(0);
    expect(offerSecondsLeft(NOW - 5_000, NOW)).toBe(0);
  });
  it('is zero after a long background, not the seconds the card had when it froze', () => {
    // The app went to the background with 50 s left and came back 5 minutes later.
    expect(offerSecondsLeft(NOW + 50_000, NOW + 300_000)).toBe(0);
  });
});

describe('offerElapsedFraction', () => {
  it('is 0 at the start, 1 at the deadline, clamped outside', () => {
    expect(offerElapsedFraction(NOW, NOW + 60_000, NOW)).toBe(0);
    expect(offerElapsedFraction(NOW, NOW + 60_000, NOW + 30_000)).toBeCloseTo(0.5);
    expect(offerElapsedFraction(NOW, NOW + 60_000, NOW + 90_000)).toBe(1);
    expect(offerElapsedFraction(NOW, NOW + 60_000, NOW - 1_000)).toBe(0);
  });
  it('is 1 when the window is empty', () => {
    expect(offerElapsedFraction(NOW, NOW, NOW)).toBe(1);
  });
});
