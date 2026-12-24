import { act, type ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, isDisabled, press, queryAllButtons, queryAllByText, renderScreen, screenText } from './dom';
import { emptyRestResponse, installFakeSupabase, json } from './fakeSupabase';
import { refocusScreens } from './stubs/expo-router';

const path = '/rest/v1/incident_reports';
const first = '00000000-0000-4000-8000-000000000416';
const second = '00000000-0000-4000-8000-000000000417';
const failure = () => json({ message: 'synthetic backend trace' }, { status: 500 });
const reports = () => json(Array.from({ length: 6 }, (_, id) => ({
  id: String(id), type: 'vehicle_issue', status: 'resolved', created_at: '2026-12-01T12:00:00Z',
})));
const label = (key: string) => String(i18n.t(key, { ns: 'common' }));
const report = (status: string) => json([
  { id: 'fixture', type: 'vehicle_issue', status, created_at: '2026-12-01T12:00:00Z' },
]);
const status = (value: string) => label(`safety.report_status_${value}`);

function heldRead() {
  let complete!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => { complete = resolve; });
  return { response, complete };
}

/** The two ways a person comes back to the screen: from another screen, or from another app. */
const comeBack = {
  screen: async () => {
    await act(async () => { refocusScreens(); });
    await flush();
  },
  app: async () => {
    for (const state of ['hidden', 'visible'] as const) {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await flush();
    }
  },
};

function serve(...responses: Promise<Response>[]) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath(path, () => responses.shift() ?? failure());
  return {
    reads: () => backend.requests.filter((request) => request.path.startsWith(path)),
    other: () => backend.requests.filter((request) => !request.path.startsWith(path)),
    checkReadOnly: () => expect(backend.requests.every(({ method }) => method === 'GET')).toBe(true),
  };
}

function checkEmergencyButtons() {
  for (const service of ['police', 'ambulance', 'fire']) {
    expect(isDisabled(getButton(label(`safety.${service}_number`)))).toBe(false);
  }
}

export function safetyHistoryCases(
  Screen: ComponentType,
  setUser: (id: string | null) => void,
  checkToast: (message: string | null) => void,
) {
  const switchUser = async (id: string | null) => {
    await act(async () => setUser(id));
    await flush();
  };

  describe.each(['es', 'en', 'pt'])('Safety Center history in %s', (language) => {
    it('keeps emergency actions available during loading, repeated failures and retry', async () => {
      await i18n.changeLanguage(language);
      const initial = heldRead();
      const retry = heldRead();
      const backend = serve(initial.response, retry.response, Promise.resolve(reports()));
      setUser(first);
      await renderScreen(Screen);
      await flush();
      const other = backend.other();
      const empty = label('safety.no_reports');
      const error = label('errors.safety_load_failed');
      const button = label('retry');
      expect(backend.reads()).toHaveLength(1);
      expect(screenText()).not.toContain(empty);
      expect(queryAllButtons(button)).toHaveLength(0);
      checkEmergencyButtons();

      for (const [index, read] of [initial, retry].entries()) {
        read.complete(failure());
        await flush();
        checkEmergencyButtons();
        checkToast(error);
        expect(screenText()).toContain(error);
        expect(screenText()).not.toContain('synthetic backend trace');
        expect(screenText()).not.toContain(empty);
        await press(getButton(button));
        await flush();
        expect(queryAllButtons(button)).toHaveLength(0);
        expect(screenText()).not.toContain(error);
        expect(screenText()).not.toContain(empty);
        expect(backend.reads()).toHaveLength(index + 2);
      }
      expect(queryAllByText(label('safety.report_type_vehicle_issue'))).toHaveLength(5);
      expect(queryAllByText(label('safety.report_status_resolved'))).toHaveLength(5);
      expect(backend.other()).toEqual(other);
      backend.checkReadOnly();
    });

    it('only reports an empty history after a successful empty read', async () => {
      await i18n.changeLanguage(language);
      const backend = serve(Promise.resolve(json([])));
      setUser(first);
      await renderScreen(Screen);
      await flush();
      expect(screenText()).toContain(label('safety.no_reports'));
      expect(queryAllButtons(label('retry'))).toHaveLength(0);
      expect(screenText()).not.toContain(label('errors.safety_load_failed'));
      checkToast(null);
      checkEmergencyButtons();
      backend.checkReadOnly();
    });
  });

  it('clears old reports when switching owners and never reads without a user', async () => {
    const next = heldRead();
    const backend = serve(Promise.resolve(reports()), next.response);
    setUser(null);
    await renderScreen(Screen);
    await flush();
    expect(backend.reads()).toHaveLength(0);
    expect(screenText()).not.toContain(label('safety.no_reports'));
    checkEmergencyButtons();
    await switchUser(first);
    expect(screenText()).toContain(label('safety.report_type_vehicle_issue'));
    await switchUser(second);
    expect(screenText()).not.toContain(label('safety.report_type_vehicle_issue'));
    expect(backend.reads()[1]?.path).toContain(second);
    next.complete(json([]));
    await flush();
    expect(screenText()).toContain(label('safety.no_reports'));
    backend.checkReadOnly();
  });

  it.each(['failure', 'success', 'unmount'])('ignores an obsolete response after %s', async (outcome) => {
    const old = heldRead();
    const backend = serve(old.response, Promise.resolve(json([])));
    setUser(first);
    const view = await renderScreen(Screen);
    await flush();
    if (outcome === 'unmount') await view.unmount();
    else await switchUser(second);
    old.complete(outcome === 'success' ? reports() : failure());
    await flush();
    checkToast(null);
    if (outcome !== 'unmount') {
      expect(screenText()).toContain(label('safety.no_reports'));
      expect(screenText()).not.toContain(label('safety.report_type_vehicle_issue'));
      expect(queryAllButtons(label('retry'))).toHaveLength(0);
    }
    backend.checkReadOnly();
  });

  describe('TG-462 coming back to the Safety Center', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    /** The screen of `first`, already showing the answer of its first read. */
    async function open(shown: Response, ...next: Promise<Response>[]) {
      const backend = serve(Promise.resolve(shown), ...next);
      setUser(first);
      const view = await renderScreen(Screen);
      await flush();
      expect(backend.reads()).toHaveLength(1);
      return { ...backend, view };
    }

    async function answer(read: ReturnType<typeof heldRead>, response: Response) {
      await act(async () => { read.complete(response); });
      await flush();
    }

    function checkOnlyShows(value: string) {
      expect(queryAllByText(label('safety.report_type_vehicle_issue'))).toHaveLength(1);
      expect(queryAllByText(status(value))).toHaveLength(1);
      expect(screenText()).not.toContain(label('safety.no_reports'));
      expect(screenText()).not.toContain(label('errors.safety_load_failed'));
      expect(queryAllButtons(label('retry'))).toHaveLength(0);
      checkEmergencyButtons();
    }

    it.each(['screen', 'app'] as const)('shows a report that support resolved meanwhile (another %s)', async (from) => {
      const again = heldRead();
      const backend = await open(report('open'), again.response);
      await comeBack[from]();
      expect(backend.reads()).toHaveLength(2);
      // The list stays up while the new one is on its way: no skeleton.
      checkOnlyShows('open');
      await answer(again, report('resolved'));
      checkOnlyShows('resolved');
      expect(queryAllByText(status('open'))).toHaveLength(0);
      checkToast(null);
      backend.checkReadOnly();
    });

    it.each(['screen', 'app'] as const)('keeps the list when the new read fails (another %s)', async (from) => {
      const again = heldRead();
      const backend = await open(report('open'), again.response, Promise.resolve(report('resolved')));
      await comeBack[from]();
      await answer(again, failure());
      checkOnlyShows('open');
      checkToast(null);
      await comeBack[from]();
      expect(backend.reads()).toHaveLength(3);
      checkOnlyShows('resolved');
    });

    it('keeps an empty history through a failed read, and shows a report made since', async () => {
      const backend = await open(json([]), Promise.resolve(failure()), Promise.resolve(report('open')));
      await comeBack.screen();
      expect(backend.reads()).toHaveLength(2);
      expect(screenText()).toContain(label('safety.no_reports'));
      expect(queryAllButtons(label('retry'))).toHaveLength(0);
      checkToast(null);
      await comeBack.screen();
      checkOnlyShows('open');
    });

    it('keeps the error on screen until a read succeeds', async () => {
      const again = heldRead();
      const backend = await open(failure(), again.response, Promise.resolve(report('open')));
      const error = label('errors.safety_load_failed');
      await comeBack.screen();
      expect(backend.reads()).toHaveLength(2);
      expect(queryAllByText(error)).toHaveLength(1);
      getButton(label('retry'));
      await answer(again, failure());
      expect(queryAllByText(error)).toHaveLength(1);
      getButton(label('retry'));
      await comeBack.screen();
      checkOnlyShows('open');
    });

    /** The screen of `first`, with its first read still open. */
    async function openWaiting(...next: Promise<Response>[]) {
      const initial = heldRead();
      const backend = serve(initial.response, ...next);
      setUser(first);
      const view = await renderScreen(Screen);
      await flush();
      expect(backend.reads()).toHaveLength(1);
      return { ...backend, view, initial };
    }

    it.each(['screen', 'app'] as const)('reads once more after the first read when the person came back during it (another %s)', async (from) => {
      const again = heldRead();
      const backend = await openWaiting(again.response);
      await comeBack[from]();
      await comeBack[from]();
      expect(backend.reads()).toHaveLength(1);
      await answer(backend.initial, report('open'));
      checkOnlyShows('open');
      expect(backend.reads()).toHaveLength(2);
      await answer(again, report('resolved'));
      checkOnlyShows('resolved');
      expect(backend.reads()).toHaveLength(2);
      checkToast(null);
      backend.checkReadOnly();
    });

    it.each(['success', 'failure'])('does not show a first read that failed before the person came back, only the next one (%s)', async (outcome) => {
      const again = heldRead();
      const error = label('errors.safety_load_failed');
      const backend = await openWaiting(again.response);
      await comeBack.app();
      await answer(backend.initial, failure());
      expect(backend.reads()).toHaveLength(2);
      expect(screenText()).not.toContain(error);
      expect(screenText()).not.toContain(label('safety.no_reports'));
      checkToast(null);
      await answer(again, outcome === 'success' ? report('resolved') : failure());
      expect(backend.reads()).toHaveLength(2);
      if (outcome === 'success') checkOnlyShows('resolved');
      else {
        expect(queryAllByText(error)).toHaveLength(1);
        getButton(label('retry'));
      }
    });

    it('reads once more after a retry when the person came back during it', async () => {
      const [retry, again] = [heldRead(), heldRead()];
      const backend = await open(failure(), retry.response, again.response);
      await press(getButton(label('retry')));
      await comeBack.screen();
      await comeBack.app();
      expect(backend.reads()).toHaveLength(2);
      await answer(retry, report('open'));
      checkOnlyShows('open');
      expect(backend.reads()).toHaveLength(3);
      await answer(again, report('resolved'));
      checkOnlyShows('resolved');
      expect(backend.reads()).toHaveLength(3);
    });

    it.each(['another account', 'no account', 'leaving the screen'])('forgets that the person came back: %s', async (change) => {
      const backend = await openWaiting(Promise.resolve(json([])));
      await comeBack.app();
      if (change === 'leaving the screen') await backend.view.unmount();
      else await switchUser(change === 'no account' ? null : second);
      await answer(backend.initial, report('open'));
      expect(backend.reads()).toHaveLength(change === 'another account' ? 2 : 1);
      checkToast(null);
    });

    it.each(['success', 'failure'])('waits for the retry when an older read ends first (%s)', async (outcome) => {
      const older = heldRead();
      const retry = heldRead();
      const backend = await open(failure(), older.response, retry.response);
      await comeBack.screen();
      await press(getButton(label('retry')));
      expect(backend.reads()).toHaveLength(3);
      await answer(older, outcome === 'success' ? report('open') : failure());
      expect(screenText()).not.toContain(label('errors.safety_load_failed'));
      expect(queryAllByText(status('open'))).toHaveLength(0);
      await answer(retry, report('resolved'));
      checkOnlyShows('resolved');
    });

    it.each(['success', 'failure'])('drops a late %s of the previous account', async (outcome) => {
      const late = heldRead();
      const next = heldRead();
      const backend = await open(report('open'), late.response, next.response);
      await comeBack.screen();
      await switchUser(second);
      expect(backend.reads()).toHaveLength(3);
      await answer(late, outcome === 'success' ? report('resolved') : failure());
      expect(queryAllByText(label('safety.report_type_vehicle_issue'))).toHaveLength(0);
      expect(queryAllButtons(label('retry'))).toHaveLength(0);
      await answer(next, json([]));
      expect(screenText()).toContain(label('safety.no_reports'));
      expect(queryAllByText(label('safety.report_type_vehicle_issue'))).toHaveLength(0);
      checkToast(null);

      // Coming back reads the account on screen, not the one that left.
      await comeBack.screen();
      expect(backend.reads().map(({ path: read }) => read.includes(second))).toEqual([false, false, true, true]);
    });

    it('never goes back to an older answer, and does not wait for the newest one', async () => {
      const [slow, slower, newest] = [heldRead(), heldRead(), heldRead()];
      const backend = await open(report('open'), slow.response, slower.response, newest.response);
      for (let i = 0; i < 3; i++) await comeBack.app();
      expect(backend.reads()).toHaveLength(4);
      await answer(slower, report('investigating'));
      checkOnlyShows('investigating');
      await answer(slow, report('open'));
      checkOnlyShows('investigating');
      await answer(newest, report('resolved'));
      checkOnlyShows('resolved');
    });

    it('stops with the screen: a late answer after leaving it shows nothing', async () => {
      const late = heldRead();
      const backend = await open(report('open'), late.response);
      await comeBack.screen();
      await backend.view.unmount();
      await answer(late, failure());
      checkToast(null);
      await comeBack.app();
      expect(backend.reads()).toHaveLength(2);
    });
  });
}
