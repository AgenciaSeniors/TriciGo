import { describe, it, expect } from 'vitest';
import { decideIncomingOffer } from '../incomingOffer';

const NOW = Date.parse('2026-10-07T12:00:00.000Z');
const at = (secondsFromNow: number) => new Date(NOW + secondsFromNow * 1000).toISOString();

describe('decideIncomingOffer', () => {
  it('adds an offer the app has never heard of', () => {
    expect(decideIncomingOffer(at(60), null, null, NOW, 2900)).toBe('add');
    expect(decideIncomingOffer(undefined, null, null, NOW, 2900)).toBe('add');
  });

  it('ignores the same offer heard twice (poll after realtime, or two polls)', () => {
    expect(decideIncomingOffer(at(60), { expiresAt: at(60) }, null, NOW, 2900)).toBe('ignore');
  });

  it('ignores a copy that does not expire later than the one on screen', () => {
    expect(decideIncomingOffer(at(30), { expiresAt: at(60) }, null, NOW, 2900)).toBe('ignore');
  });

  it('refreshes the card in place when support extends the live offer to a later expiry', () => {
    expect(decideIncomingOffer(at(120), { expiresAt: at(20) }, null, NOW, 2900)).toBe('replace');
  });

  it('adds it again, as news, when the copy on screen had already lapsed (a re-armed offer)', () => {
    expect(decideIncomingOffer(at(120), { expiresAt: at(-5) }, null, NOW, 2900)).toBe('add');
    expect(decideIncomingOffer(at(120), { expiresAt: at(0) }, null, NOW, 2900)).toBe('add');
  });

  it('keeps a refusal ("No me sirve") at the same fare, whatever the expiry', () => {
    // The normal re-offer re-arms a refused offer every few minutes with a later expiry; it must
    // not bring the card back. Support assigns directly instead.
    expect(decideIncomingOffer(at(40), null, { fareCup: 2900 }, NOW, 2900)).toBe('ignore');
    expect(decideIncomingOffer(at(120), null, { fareCup: 2900 }, NOW, 2900)).toBe('ignore');
    expect(decideIncomingOffer(undefined, null, { fareCup: 2900 }, NOW, 2900)).toBe('ignore');
    expect(decideIncomingOffer(at(120), { expiresAt: at(20) }, { fareCup: 2900 }, NOW, 2900)).toBe('ignore');
  });

  it('brings a dismissed ride back when the rider raised the fare (00708)', () => {
    expect(decideIncomingOffer(at(60), null, { fareCup: 2900 }, NOW, 3190)).toBe('add');
  });

  it('keeps the dismissal for the same or a lower fare, or an unknown one', () => {
    expect(decideIncomingOffer(at(60), null, { fareCup: 2900 }, NOW, 2900)).toBe('ignore');
    expect(decideIncomingOffer(at(60), null, { fareCup: 2900 }, NOW, 2500)).toBe('ignore');
    expect(decideIncomingOffer(at(60), null, { fareCup: 2900 }, NOW, null)).toBe('ignore');
    expect(decideIncomingOffer(at(60), null, { fareCup: null }, NOW, 3190)).toBe('ignore');
  });

  it('never refreshes a cached copy when an expiry is missing or unreadable', () => {
    expect(decideIncomingOffer(at(120), { expiresAt: undefined }, null, NOW, 2900)).toBe('ignore');
    expect(decideIncomingOffer(null, { expiresAt: at(60) }, null, NOW, 2900)).toBe('ignore');
    expect(decideIncomingOffer('not a date', { expiresAt: at(60) }, null, NOW, 2900)).toBe('ignore');
  });

  it('compares instants, not strings (the server may send another offset format)', () => {
    // 12:02:00Z written as -04:00 is later than 12:01:00Z even though it sorts earlier as text.
    expect(decideIncomingOffer('2026-10-07T08:02:00-04:00', { expiresAt: '2026-10-07T12:01:00Z' }, null, NOW, 2900)).toBe(
      'replace',
    );
  });
});
