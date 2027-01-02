// ============================================================
// The driver's "Cancelar viaje" sheet (00726, TG-64): the reasons, what cancelling does (from
// preview_driver_cancellation), the text required for "Otro motivo", and what it sends.
//
// The confirmation carries the consequence the sheet showed (kind and minutes of pause) and the
// server checks it with its own clock: the phone's clock never decides whether a verdict still
// holds. The tests named "phone clock" run with the phone 25 s off the server, below the 30 s that
// serverClock.ts corrects, so serverNowMs() is the phone's clock there (cross-review
// pr1376-tg64-r3, B1).
// ============================================================

import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, Platform } from 'react-native';
import {
  advance, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { rideService } from '@tricigo/api';
import { CancelTripSheet, PREVIEW_TIMEOUT_MS } from '@/components/trip/CancelTripSheet';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import type { CancellationReasonCode } from '@tricigo/types';

// What each KeyboardAvoidingView was given (react-native-web's does nothing with it).
const avoiding = vi.hoisted(() => [] as Record<string, unknown>[]);
/** The style that the panel of each BottomSheet was given, as it was written. */
const panelStyles = vi.hoisted(() => [] as Record<string, unknown>[]);
/** What was asked to be shown above the keyboard. jsdom measures nothing: an iPhone showed the result. */
const revealed = vi.hoisted(() => vi.fn());
vi.mock('@tricigo/ui/useRevealFocusedField', async (importOriginal) => ({
  ...(await importOriginal<object>()), revealFocusedField: revealed,
}));
vi.mock('react-native', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    View: (props: Record<string, unknown>) => {
      if (props.testID === 'bottom-sheet-panel') panelStyles.push(props.style as Record<string, unknown>);
      return createElement(original.View as string, props);
    },
    KeyboardAvoidingView: ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) => {
      avoiding.push(props);
      return createElement('div', null, children);
    },
  };
});

const D = { ns: 'driver' };
let backend: FakeSupabase;
const onConfirm = vi.fn();
const onClose = vi.fn();

function previewBody(req: { body: unknown }): Record<string, unknown> {
  const reason = (req.body as { p_reason?: string }).p_reason;
  if (reason === 'breakdown') {
    return { kind: 'exempt_reason', counted: false, strike: null, pause_minutes: 0, grace_seconds: 120, window_days: 7 };
  }
  return { kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: '2026-12-05T16:15:00Z',
           grace_seconds: 120, window_days: 7 };
}

/** A grace verdict as the server sends it: when it ends, and how long it had left when it answered. */
const grace = (endsAt: number, leftMs: number) => ({
  kind: 'grace', counted: false, strike: null, pause_minutes: 0, grace_seconds: 120, window_days: 7,
  changes_at: new Date(endsAt).toISOString(), changes_in_ms: leftMs,
});

const COUNTED = { kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: '2026-12-05T16:15:00Z',
                 grace_seconds: 120, window_days: 7, changes_at: null, changes_in_ms: null };

/** A preview answer the test hands out when it wants. */
function held() {
  let give: (r: Response) => void = () => {};
  const answer = new Promise<Response>((resolve) => { give = resolve; });
  return { answer, give: (body: unknown) => give(json(body)) };
}

/** onConfirm through the real service and the fake server below, as the trip screen does. */
const viaServer = vi.fn(async (reason: CancellationReasonCode, note: string | null, expected?: unknown) => {
  try {
    await (rideService.driverCancelRide as (...a: unknown[]) => Promise<unknown>)('ride-1', reason, note, expected);
    return 'cancelled';
  } catch (err) {
    return (err as { code?: string }).code === 'DRIVER_CANCEL_VERDICT_CHANGED' ? 'verdict_changed' : 'failed';
  }
});

/**
 * The server side of driver_cancel_ride (00726): it recomputes the verdict with its own clock and,
 * when the app sent the consequence it showed and that is not the verdict now, cancels nothing.
 */
function serverCancels(verdictNow: () => { kind: string; pause_minutes: number }) {
  const cancelled: Record<string, unknown>[] = [];
  backend.onPath('/rest/v1/rpc/driver_cancel_ride', (req) => {
    const b = req.body as Record<string, unknown>;
    const v = verdictNow();
    if (b.p_expected_kind != null
        && (b.p_expected_kind !== v.kind || Number(b.p_expected_pause_minutes ?? 0) !== v.pause_minutes)) {
      return json({ error: 'verdict_changed', kind: v.kind, pause_minutes: v.pause_minutes });
    }
    cancelled.push(b);
    return json({ success: true, rating_penalized: false, is_grace: true, cancel_count_24h: 0,
      driver_cancellation: { kind: v.kind, counted: v.pause_minutes > 0, strike: 1, pause_minutes: v.pause_minutes,
        pause_until: null, needs_review: false } });
  });
  return cancelled;
}

const cancelRequests = () => backend.requests.filter((r) => r.path.endsWith('/rpc/driver_cancel_ride'));
const previewRequests = () => backend.requests.filter((r) => r.path.endsWith('/rpc/preview_driver_cancellation'));

async function open(initialReason: CancellationReasonCode | null = null, confirm: (...a: never[]) => unknown = onConfirm) {
  await renderScreen(CancelTripSheet, { visible: true, rideId: 'ride-1', initialReason, onClose, onConfirm: confirm as never });
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/preview_driver_cancellation', (req) => json(previewBody(req)));
  onConfirm.mockReset();
  onClose.mockReset();
  viaServer.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('driver cancel sheet', () => {
  it('lists the reasons, without "El pasajero no apareció"', async () => {
    await open();
    for (const key of ['too_far', 'accepted_by_mistake', 'rider_asked', 'cant_find_rider', 'breakdown',
      'safety', 'changed_plans', 'other']) {
      expect(getButton(tr(`trip.cancel_reason_${key}`, D))).toBeTruthy();
    }
    expect(queryAllButtons(tr('trip.cancel_reason_no_show', D))).toHaveLength(0);
    expect(queryAllButtons(tr('trip.cancel_reason_emergency', D))).toHaveLength(0);
    expect(getButton(tr('trip.cancel_emergency_action', D))).toBeTruthy();
  });

  it('opens the same consequence and confirmation step from the separate emergency action', async () => {
    await open();
    await press(getButton(tr('trip.cancel_emergency_action', D)));
    await waitFor(() => expect(previewRequests()).toHaveLength(1));
    expect(previewRequests()[0]?.body).toEqual({ p_ride_id: 'ride-1', p_reason: 'emergency' });
    expect(screenText()).toContain(tr('trip.cancel_reason_emergency', D));
    expect(onConfirm).not.toHaveBeenCalled();
    await waitFor(() => expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(false));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('emergency', null, { kind: 'counted', pause_minutes: 15 });
  });

  it('shows the pause before confirming and sends the reason, the text and the consequence it showed', async () => {
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));

    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'));
    const req = backend.requests.find((r) => r.path.endsWith('/rpc/preview_driver_cancellation'));
    expect(req?.body).toEqual({ p_ride_id: 'ride-1', p_reason: 'too_far' });

    await typeInto(getField(tr('trip.cancel_note_label', D)), '  Estaba a 20 km  ');
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('too_far', 'Estaba a 20 km', { kind: 'counted', pause_minutes: 15 });
  });

  it('"Otro motivo" needs the text before it can send', async () => {
    await open();
    await press(getButton(tr('trip.cancel_reason_other', D)));
    const submit = getButton(tr('trip.cancel_submit', D));
    expect(isDisabled(submit)).toBe(true);
    expect(screenText()).toContain(tr('trip.cancel_note_required', D));
    await press(submit);
    expect(onConfirm).not.toHaveBeenCalled();

    await typeInto(getField(tr('trip.cancel_note_label', D)), 'Se me pinchó la goma');
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(false);
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('other', 'Se me pinchó la goma', { kind: 'counted', pause_minutes: 15 });
  });

  it('an exempt reason says it does not stop offers, and sends without text', async () => {
    await open();
    await press(getButton(tr('trip.cancel_reason_breakdown', D)));
    await waitFor(() => expect(screenText()).toContain(tr('trip.cancel_effect_exempt', D)));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('breakdown', null, { kind: 'exempt_reason', pause_minutes: 0 });
  });

  it('when the preview cannot be read, says nothing about it and lets the driver cancel without a consequence to check', async () => {
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => json({ error: 'ride_not_active' }));
    await open();
    await press(getButton(tr('trip.cancel_reason_changed_plans', D)));
    await waitFor(() => expect(screenText()).not.toContain(tr('trip.cancel_effect_loading', D)));
    expect(screenText()).not.toContain('no recibirás ofertas');
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('changed_plans', null, null);
  });

  it('the no-show button opens on that reason, with what the server will do', async () => {
    await open('no_show');
    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'));
    expect(screenText()).toContain(tr('trip.cancel_reason_no_show', D));
    expect(queryAllButtons(tr('trip.cancel_reason_too_far', D))).toHaveLength(0);
    const req = backend.requests.find((r) => r.path.endsWith('/rpc/preview_driver_cancellation'));
    expect(req?.body).toEqual({ p_ride_id: 'ride-1', p_reason: 'no_show' });
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('no_show', null, { kind: 'counted', pause_minutes: 15 });
  });

  it('asks again when the verdict changes by itself (the grace runs out)', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T16:00:00Z') });
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      return calls === 1 ? json(grace(Date.now() + 200, 200)) : json(COUNTED);
    });
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    // The 200 ms hint is shorter than the sheet's 250 ms minimum recheck.
    await advance(249);
    expect(calls).toBe(1);
    expect(screenText()).toContain(tr('trip.cancel_effect_grace', D));
    await advance(1);
    expect(screenText()).toContain('no recibirás ofertas durante 15 minutos');
    expect(screenText()).not.toContain(tr('trip.cancel_effect_grace', D));
    expect(calls).toBe(2);
  });

  it('cannot confirm while the verdict of the reason is still loading', async () => {
    const preview = held();
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => preview.answer);
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    expect(screenText()).toContain(tr('trip.cancel_effect_loading', D));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).not.toHaveBeenCalled();

    preview.give(COUNTED);
    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(false);
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('too_far', null, { kind: 'counted', pause_minutes: 15 });
  });

  it('drops the grace when it runs out and cannot confirm until the new verdict comes', async () => {
    const second = held();
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      return calls === 1 ? json(grace(Date.now() + 300, 300)) : second.answer;
    });
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    await waitFor(() => expect(screenText()).toContain(tr('trip.cancel_effect_grace', D)));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(false);

    await waitFor(() => expect(calls).toBe(2), 3000);
    expect(screenText()).not.toContain(tr('trip.cancel_effect_grace', D));
    expect(screenText()).toContain(tr('trip.cancel_effect_loading', D));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).not.toHaveBeenCalled();

    second.give(COUNTED);
    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('too_far', null, { kind: 'counted', pause_minutes: 15 });
  });

  it('a verdict that never comes counts as unknown after the timeout, and the driver can cancel', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T16:00:00Z') });
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => new Promise<Response>(() => {}));
    await open();
    await press(getButton(tr('trip.cancel_reason_changed_plans', D)));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);

    await advance(PREVIEW_TIMEOUT_MS - 100);
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);
    await advance(200);
    expect(screenText()).not.toContain(tr('trip.cancel_effect_loading', D));
    expect(screenText()).not.toContain('no recibirás ofertas');
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('changed_plans', null, null);
  });

  // ── The server keeps the promise (cross-review pr1376-tg64-r3, B1) ──────────────────────────────

  it('phone clock 25 s behind: a grace that already ended on the server is not confirmed; the sheet asks again', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T16:00:00Z') });
    const serverNow = () => Date.now() + 25_000; // under the 30 s serverClock.ts corrects
    const graceEnds = serverNow() - 10_000; // ended on the server 10 s ago; 15 s ahead by the phone
    const cancelled = serverCancels(() => (serverNow() < graceEnds
      ? { kind: 'grace', pause_minutes: 0 } : { kind: 'counted', pause_minutes: 15 }));
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      // The first answer was computed 2 s before the grace ended and arrived late.
      return calls === 1 ? json(grace(graceEnds, 2_000)) : json(COUNTED);
    });
    await open(null, viaServer);
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    expect(screenText()).toContain(tr('trip.cancel_effect_grace', D));

    // The tap comes before the phone's clock reaches changes_at and before the sheet asks again.
    expect(Date.now()).toBeLessThan(graceEnds);
    await press(getButton(tr('trip.cancel_submit', D)));
    await advance(0);

    // The confirmation carried what the sheet showed, and the server refused it: nothing was cancelled.
    expect(cancelRequests()[0]?.body).toMatchObject({ p_ride_id: 'ride-1', p_reason: 'too_far',
      p_expected_kind: 'grace', p_expected_pause_minutes: 0 });
    expect(cancelled).toHaveLength(0);
    expect(await viaServer.mock.results[0]!.value).toBe('verdict_changed');

    // The sheet stays open, asks again, and shows the new verdict with a word about the change.
    await advance(0);
    expect(calls).toBe(2);
    expect(screenText()).toContain('no recibirás ofertas durante 15 minutos');
    expect(screenText()).not.toContain(tr('trip.cancel_effect_grace', D));
    expect(screenText()).toContain(tr('trip.cancel_verdict_changed', D));
    expect(onClose).not.toHaveBeenCalled();

    // Confirming the new verdict goes through.
    await press(getButton(tr('trip.cancel_submit', D)));
    await advance(0);
    expect(cancelRequests()[1]?.body).toMatchObject({ p_expected_kind: 'counted', p_expected_pause_minutes: 15 });
    expect(cancelled).toHaveLength(1);
  });

  it('phone clock 25 s behind: the sheet asks again when the server said the verdict changes, not 25 s later', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T16:00:00Z') });
    const serverNow = () => Date.now() + 25_000;
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      return calls === 1 ? json(grace(serverNow() + 5_000, 5_000)) : json(COUNTED);
    });
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    expect(screenText()).toContain(tr('trip.cancel_effect_grace', D));
    await advance(4_900);
    expect(calls).toBe(1);
    await advance(200);
    expect(calls).toBe(2);
    expect(screenText()).toContain('no recibirás ofertas durante 15 minutos');
  });

  it('phone clock 25 s ahead: a grace the server still keeps is shown and confirmed, without asking in a loop', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T16:00:00Z') });
    const serverNow = () => Date.now() - 25_000;
    const graceEnds = serverNow() + 5_000; // 20 s in the past by the phone's clock
    const cancelled = serverCancels(() => (serverNow() < graceEnds
      ? { kind: 'grace', pause_minutes: 0 } : { kind: 'counted', pause_minutes: 15 }));
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      return calls === 1 ? json(grace(graceEnds, 5_000)) : json(COUNTED);
    });
    await open(null, viaServer);
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    expect(screenText()).toContain(tr('trip.cancel_effect_grace', D));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(false);
    await advance(3_000);
    expect(calls).toBe(1);

    await press(getButton(tr('trip.cancel_submit', D)));
    await advance(0);
    expect(cancelRequests()[0]?.body).toMatchObject({ p_expected_kind: 'grace', p_expected_pause_minutes: 0 });
    expect(cancelled).toHaveLength(1);
    expect(await viaServer.mock.results[0]!.value).toBe('cancelled');
  });

  it('a tap after the phone slept past the grace: the server refuses it and the sheet shows the new verdict', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T16:00:00Z') });
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      return calls === 1 ? json(grace(Date.now() + 60_000, 60_000)) : json(COUNTED);
    });
    onConfirm.mockResolvedValueOnce('verdict_changed').mockResolvedValueOnce('cancelled');
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    expect(screenText()).toContain(tr('trip.cancel_effect_grace', D));

    // The phone slept: the clock moved past changes_at and the timer has not run yet.
    vi.setSystemTime(new Date('2026-12-05T16:02:00Z'));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('too_far', null, { kind: 'grace', pause_minutes: 0 });
    await advance(0);
    expect(calls).toBe(2);
    expect(screenText()).toContain('no recibirás ofertas durante 15 minutos');
    expect(screenText()).toContain(tr('trip.cancel_verdict_changed', D));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenLastCalledWith('too_far', null, { kind: 'counted', pause_minutes: 15 });
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('while the cancellation is being sent it cannot be sent again, and a changed verdict keeps the text', async () => {
    let finish: (v: string) => void = () => {};
    onConfirm.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await open();
    await press(getButton(tr('trip.cancel_reason_other', D)));
    await typeInto(getField(tr('trip.cancel_note_label', D)), 'Se rompió la cadena');
    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    const sending = getButton(tr('trip.cancel_sending', D));
    expect(isDisabled(sending)).toBe(true);
    await press(sending);
    await press(getButton(tr('trip.cancel_other_reason', D)));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screenText()).toContain(tr('trip.cancel_reason_other', D));

    finish('verdict_changed');
    await waitFor(() => expect(previewRequests()).toHaveLength(2));
    await waitFor(() => expect(screenText()).toContain(tr('trip.cancel_verdict_changed', D)));
    expect(getField(tr('trip.cancel_note_label', D)).value).toBe('Se rompió la cadena');
  });

  it('"Elegir otro motivo" goes back to the list', async () => {
    await open();
    await press(getButton(tr('trip.cancel_reason_rider_asked', D)));
    await press(getButton(tr('trip.cancel_other_reason', D)));
    expect(getButton(tr('trip.cancel_reason_too_far', D))).toBeTruthy();
  });
});

// TG-150: on an iPhone the keyboard covered the text and "Cancelar viaje", which "Otro motivo" needs
// to enable. The sheet is a full-screen modal, where KeyboardAvoidingView measures right (the shared
// BottomSheet uses it too). jsdom has no keyboard: the lift was checked on the simulator.
// TG-12: on Android nothing lifted it. In the emulator (360 × 800) the keyboard began at 501, with the
// text from 542 to 614 and the button from 666 to 715. The room comes from the shared BottomSheet.
describe('keyboard', () => {
  it('the sheet is inside a view that rises with the keyboard on iOS and stays as it was on Android', async () => {
    avoiding.length = 0;
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'ios';
    try {
      await open('other');
      expect(avoiding.at(-1)).toMatchObject({ behavior: 'padding' });
    } finally {
      (Platform as { OS: string }).OS = os;
    }
    await open('other');
    expect(avoiding.at(-1)?.behavior).toBeUndefined();
  });

  it('on iOS the note is shown whole when the keyboard opens, and scrolls inside when it is long (TG-150)', async () => {
    const os = Platform.OS;
    const shown: Array<(event: unknown) => void> = [];
    const add = vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: (event: unknown) => void) => {
      if (name === 'keyboardDidShow') shown.push(listener);
      return { remove: () => {} };
    }) as never);
    try {
      (Platform as { OS: string }).OS = 'ios';
      await open('too_far');
      revealed.mockClear();
      await act(async () => shown.forEach((listener) => listener({ endCoordinates: { screenY: 500, height: 300 } })));
      expect(revealed).toHaveBeenCalledTimes(1);
      const [, scroll, content, , covered] = revealed.mock.calls[0]!;
      const note = getField(tr('trip.cancel_note_label', D));
      // Measured against the end of the list: the sheet leaves room of its own under it.
      expect(covered).toBe(0);
      expect((content as HTMLElement).contains(note) && scroll).toBeTruthy();
      expect(note.style.maxHeight).toBe('160px');
    } finally {
      add.mockRestore();
      (Platform as { OS: string }).OS = os;
    }
  });

  it('on Android the panel leaves the room of the keyboard, with the text and the button in what scrolls', async () => {
    const shown: Array<(event: unknown) => void> = [];
    vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: (event: unknown) => void) => {
      if (name === 'keyboardDidShow') shown.push(listener);
      return { remove: () => {} };
    }) as never);
    await open('other');
    const note = getField(tr('trip.cancel_note_label', D));
    const panel = note.closest<HTMLElement>('[data-testid="bottom-sheet-panel"]')!;
    expect(panel.contains(getButton(tr('trip.cancel_submit', D)))).toBe(true);
    const room = () => Number.parseFloat(getComputedStyle(panel).paddingBottom);
    const closed = room();
    await act(async () => shown.forEach((listener) => listener({ endCoordinates: { screenX: 0, screenY: 501, width: 360, height: 299 } })));
    expect(room() - closed).toBeGreaterThan(250);
    vi.restoreAllMocks();
  });

  // Off, it was dark text at half opacity: 2:1 on the sheet. The opacity is not in the color, so it is looked at too.
  it('its buttons are read when they are off, and while the cancellation is sent', async () => {
    const luminance = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number)
      .map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    const SHEET = 'rgb(24, 32, 58)';
    const contrast = (button: HTMLElement) => {
      const box = getComputedStyle(button);
      expect(['', '1']).toContain(box.opacity);
      const ground = luminance(/^(?:|transparent|rgba\(0, 0, 0, 0\))$/.test(box.backgroundColor) ? SHEET : box.backgroundColor);
      const text = luminance(getComputedStyle(button.querySelector('[dir="auto"]')!).color);
      return (Math.max(text, ground) + 0.05) / (Math.min(text, ground) + 0.05);
    };
    await open('other');
    const off = getButton(tr('trip.cancel_submit', D));
    expect(isDisabled(off)).toBe(true);
    expect(contrast(off)).toBeGreaterThanOrEqual(4.5);

    onConfirm.mockImplementationOnce(() => new Promise(() => {}));
    await typeInto(getField(tr('trip.cancel_note_label', D)), 'Se rompió la cadena');
    await waitFor(() => expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(false));
    const danger = getComputedStyle(getButton(tr('trip.cancel_submit', D))).backgroundColor;
    await press(getButton(tr('trip.cancel_submit', D)));
    const sending = getButton(tr('trip.cancel_sending', D));
    // Nothing is missing while it is sent: it keeps its color.
    expect(getComputedStyle(sending).backgroundColor).toBe(danger);
    expect(contrast(sending)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(getButton(tr('trip.cancel_other_reason', D)))).toBeGreaterThanOrEqual(4.5);
  });

  it('is dark in the light theme too, as the trip under it', async () => {
    await open('other');
    const panel = getField(tr('trip.cancel_note_label', D)).closest<HTMLElement>('[data-testid="bottom-sheet-panel"]')!;
    expect(getComputedStyle(panel).backgroundColor).toBe('rgb(24, 32, 58)');
  });

  // Seen in the emulator: with `backgroundColor: undefined`, "Crear ticket" had no background and could not be
  // read. A browser ignores that key, so what is checked is that it is not written.
  it('a sheet with no color of its own keeps the one of its class', async () => {
    panelStyles.length = 0;
    await renderScreen(BottomSheet, { visible: true, onClose: vi.fn(), children: null });
    expect(panelStyles.length).toBeGreaterThan(0);
    for (const style of panelStyles) expect(style).not.toHaveProperty('backgroundColor');
  });
});
