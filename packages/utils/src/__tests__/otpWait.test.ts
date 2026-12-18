import { describe, expect, it } from 'vitest';
import {
  createOtpSendGate,
  formatOtpCountdown,
  otpResendSeconds,
  otpResendWaitParam,
  startOtpCountdown,
  tickOtpCountdown,
  otpSecondsLeft,
  otpCountdownLeft,
  otpWait,
  otpWaitSeconds,
  parseOtpResendWait,
} from '../otpWait';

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

  // The web login also drops a late success for the number that was replaced: it would restart
  // the resend clock of the new number and show "Código reenviado" (access reviewer, P2).
  it('says whether any answer still belongs to the number on screen', () => {
    const gate = createOtpSendGate();
    const old = gate.send();
    expect(gate.current(old)).toBe(true);
    gate.edit();
    const now = gate.send();
    expect(gate.current(old)).toBe(false);
    expect(gate.current(now)).toBe(true);
  });
});

// After a 429 the login offers the code screen ("¿Ya te llegó un código?"), passing what is
// left of the server's wait so the screen's resend timer starts there and not at 60 s.
describe('otpResendSeconds', () => {
  it('is the cleaned wait in whole seconds, rounded up', () => {
    expect(otpResendSeconds(540)).toBe(540);
    expect(otpResendSeconds(12.2)).toBe(13);
    expect(otpResendSeconds(90_000)).toBe(86_400);
  });

  it('turns a missing or broken value into one minute, like otpWaitSeconds', () => {
    expect(otpResendSeconds(0)).toBe(60);
    expect(otpResendSeconds(-5)).toBe(60);
    expect(otpResendSeconds(Number.NaN)).toBe(60);
    expect(otpResendSeconds(Number.POSITIVE_INFINITY)).toBe(60);
  });
});

describe('otpResendWaitParam / parseOtpResendWait', () => {
  const NOW = 1_700_000_000_000;

  it('passes what is left of the block when the offer is tapped', () => {
    const block = startOtpCountdown(540, NOW);
    expect(otpResendWaitParam(block, NOW)).toBe('540');
    // Tapped 2 min after the 429 of a 9 min wait: 7 min left, not 9.
    expect(otpResendWaitParam(block, NOW + 120_000)).toBe('420');
    // A part of a second still counts as a second: never shorter than the real wait.
    expect(otpResendWaitParam(block, NOW + 999)).toBe('540');
  });

  it('does not grow when the phone clock went back between the 429 and the tap', () => {
    const block = startOtpCountdown(540, NOW);
    expect(otpResendWaitParam(block, NOW - 3_600_000)).toBe('540');
    expect(otpResendWaitParam(block, NOW - 86_400_000)).toBe('540');
  });

  it('keeps the day-cap wait (up to 24 h)', () => {
    expect(otpResendWaitParam(startOtpCountdown(86_400, NOW), NOW)).toBe('86400');
    expect(parseOtpResendWait('86400')).toBe(86_400);
  });

  it('round-trips through the route param', () => {
    for (const sec of [0.001, 0.999, 1, 61.5, 3_600, 86_400]) {
      expect(parseOtpResendWait(otpResendWaitParam(startOtpCountdown(sec, NOW), NOW))).toBe(otpResendSeconds(sec));
    }
  });

  it('starts at 60 s without the param: the normal path after a send', () => {
    expect(parseOtpResendWait(undefined)).toBe(60);
  });

  it('takes the first value when the router hands an array', () => {
    expect(parseOtpResendWait(['300', '9'])).toBe(300);
    expect(parseOtpResendWait([])).toBe(60);
  });

  it('cleans a broken or hand-made param (it is a deep-link param)', () => {
    expect(parseOtpResendWait('')).toBe(60);
    expect(parseOtpResendWait('abc')).toBe(60);
    expect(parseOtpResendWait('-5')).toBe(60);
    expect(parseOtpResendWait('Infinity')).toBe(60);
    expect(parseOtpResendWait('999999')).toBe(86_400);
    expect(parseOtpResendWait('12.5')).toBe(13);
  });
});

describe('otpSecondsLeft', () => {
  const NOW = 1_700_000_000_000;

  it('counts from a deadline, so a timer that slept in the background is not behind', () => {
    const until = NOW + 86_400_000;
    // Two hours in the background: the screen shows 22 h left, not 24 h minus a few ticks.
    expect(otpSecondsLeft(until, NOW + 7_200_000)).toBe(79_200);
  });

  it('rounds up and stops at 0', () => {
    expect(otpSecondsLeft(NOW + 59_001, NOW)).toBe(60);
    expect(otpSecondsLeft(NOW, NOW)).toBe(0);
    expect(otpSecondsLeft(NOW - 5_000, NOW)).toBe(0);
  });
});

describe('formatOtpCountdown', () => {
  it('shows minutes and seconds under an hour', () => {
    expect(formatOtpCountdown(60)).toBe('1:00');
    expect(formatOtpCountdown(59)).toBe('0:59');
    expect(formatOtpCountdown(5)).toBe('0:05');
    expect(formatOtpCountdown(582)).toBe('9:42');
    expect(formatOtpCountdown(3_599)).toBe('59:59');
  });

  it('adds hours for the day cap instead of "86400s"', () => {
    expect(formatOtpCountdown(3_600)).toBe('1:00:00');
    expect(formatOtpCountdown(83_702)).toBe('23:15:02');
    expect(formatOtpCountdown(86_400)).toBe('24:00:00');
  });

  it('never shows a fraction or a negative value', () => {
    expect(formatOtpCountdown(12.2)).toBe('0:13');
    expect(formatOtpCountdown(0)).toBe('0:00');
    expect(formatOtpCountdown(-3)).toBe('0:00');
    expect(formatOtpCountdown(Number.NaN)).toBe('0:00');
  });
});

describe('startOtpCountdown / tickOtpCountdown', () => {
  const NOW = 1_700_000_000_000;

  it('starts at the given wait and goes down with the clock', () => {
    let c = startOtpCountdown(540, NOW);
    expect(otpCountdownLeft(c)).toBe(540);
    c = tickOtpCountdown(c, NOW + 1_000);
    expect(otpCountdownLeft(c)).toBe(539);
  });

  it('counts the time the app spent in the background', () => {
    const c = tickOtpCountdown(startOtpCountdown(86_400, NOW), NOW + 7_200_000);
    expect(otpCountdownLeft(c)).toBe(79_200);
  });

  it('does not grow when the phone clock goes back (auto time correcting itself)', () => {
    let c = startOtpCountdown(60, NOW);
    c = tickOtpCountdown(c, NOW + 10_000); // 50 s left
    c = tickOtpCountdown(c, NOW + 10_000 - 3_600_000); // clock set back 1 h
    expect(otpCountdownLeft(c)).toBe(50);
    c = tickOtpCountdown(c, NOW + 11_000 - 3_600_000); // one more second passes
    expect(otpCountdownLeft(c)).toBe(49);
  });

  it('ends at 0 and stays there', () => {
    let c = startOtpCountdown(60, NOW);
    c = tickOtpCountdown(c, NOW + 60_000);
    expect(otpCountdownLeft(c)).toBe(0);
    c = tickOtpCountdown(c, NOW + 61_000);
    expect(otpCountdownLeft(c)).toBe(0);
  });
});
