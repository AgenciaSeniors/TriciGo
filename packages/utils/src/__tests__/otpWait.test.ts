import { describe, expect, it } from 'vitest';
import { createOtpSendGate, otpWait, otpWaitSeconds } from '../otpWait';

describe('otpWait', () => {
  it('rounds seconds up to whole minutes, at least 1', () => {
    expect(otpWait(1)).toEqual({ unit: 'minutes', count: 1 });
    expect(otpWait(60)).toEqual({ unit: 'minutes', count: 1 });
    expect(otpWait(61)).toEqual({ unit: 'minutes', count: 2 });
    expect(otpWait(540)).toEqual({ unit: 'minutes', count: 9 });
  });

  it('switches to hours from 60 minutes, rounding up (the daily cap can be up to 24 h)', () => {
    expect(otpWait(59 * 60)).toEqual({ unit: 'minutes', count: 59 });
    expect(otpWait(60 * 60)).toEqual({ unit: 'hours', count: 1 });
    expect(otpWait(60 * 60 + 1)).toEqual({ unit: 'hours', count: 2 });
    expect(otpWait(23.5 * 3600)).toEqual({ unit: 'hours', count: 24 });
  });

  it('treats a missing or broken value as one minute', () => {
    expect(otpWait(0)).toEqual({ unit: 'minutes', count: 1 });
    expect(otpWait(-5)).toEqual({ unit: 'minutes', count: 1 });
    expect(otpWait(Number.NaN)).toEqual({ unit: 'minutes', count: 1 });
  });
});

describe('otpWaitSeconds', () => {
  it('keeps a normal server value', () => {
    expect(otpWaitSeconds(1)).toBe(1);
    expect(otpWaitSeconds(540)).toBe(540);
    expect(otpWaitSeconds(86_400)).toBe(86_400);
  });

  it('caps at one day, the longest window the server has', () => {
    expect(otpWaitSeconds(86_401)).toBe(86_400);
    expect(otpWaitSeconds(Number.POSITIVE_INFINITY)).toBe(60);
  });

  it('turns a missing or broken value into one minute', () => {
    expect(otpWaitSeconds(0)).toBe(60);
    expect(otpWaitSeconds(-5)).toBe(60);
    expect(otpWaitSeconds(Number.NaN)).toBe(60);
  });

  it('is what otpWait shows, so the message and the block agree', () => {
    expect(otpWait(Number.POSITIVE_INFINITY)).toEqual(otpWait(otpWaitSeconds(Number.POSITIVE_INFINITY)));
    expect(otpWait(999_999)).toEqual({ unit: 'hours', count: 24 });
  });
});

describe('createOtpSendGate', () => {
  // The number field stays editable while a send is out, so a 429 can arrive after the
  // person already typed another number. That answer belongs to the old number: it must
  // not turn the button off, nor show a wait, for the new one (cross-review R1).
  const NOW = 1_700_000_000_000;

  it('blocks for the cleaned wait when the number did not change since the send', () => {
    const gate = createOtpSendGate();
    const ticket = gate.send();
    expect(gate.rateLimited(ticket, 540, NOW)).toEqual({ untilMs: NOW + 540_000, wait: { unit: 'minutes', count: 9 } });
  });

  it('ignores a 429 for a send made before the number changed', () => {
    const gate = createOtpSendGate();
    const ticket = gate.send(); // sent for 50000001
    gate.edit(); // typed 60000002 while it was out
    expect(gate.rateLimited(ticket, 86_400, NOW)).toBeNull();
  });

  it('still blocks a 429 for the new number', () => {
    const gate = createOtpSendGate();
    const old = gate.send();
    gate.edit();
    const current = gate.send();
    expect(gate.rateLimited(old, 86_400, NOW)).toBeNull();
    expect(gate.rateLimited(current, 60, NOW)).toEqual({ untilMs: NOW + 60_000, wait: { unit: 'minutes', count: 1 } });
  });

  it('uses the same cleaned value for the block and the message', () => {
    const gate = createOtpSendGate();
    const block = gate.rateLimited(gate.send(), Number.POSITIVE_INFINITY, NOW);
    expect(block).toEqual({ untilMs: NOW + otpWaitSeconds(Number.POSITIVE_INFINITY) * 1000, wait: otpWait(Number.POSITIVE_INFINITY) });
  });

  it('keeps each screen separate', () => {
    const a = createOtpSendGate();
    const b = createOtpSendGate();
    const ticket = a.send();
    b.edit();
    expect(a.rateLimited(ticket, 60, NOW)).not.toBeNull();
  });
});
