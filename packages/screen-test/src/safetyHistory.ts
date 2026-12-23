import { act, type ComponentType } from 'react';
import { describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, isDisabled, press, queryAllButtons, queryAllByText, renderScreen, screenText } from './dom';
import { emptyRestResponse, installFakeSupabase, json } from './fakeSupabase';

const path = '/rest/v1/incident_reports';
const first = '00000000-0000-4000-8000-000000000416';
const second = '00000000-0000-4000-8000-000000000417';
const failure = () => json({ message: 'synthetic backend trace' }, { status: 500 });
const reports = () => json(Array.from({ length: 6 }, (_, id) => ({
  id: String(id), type: 'vehicle_issue', status: 'resolved', created_at: '2026-12-01T12:00:00Z',
})));
const label = (key: string) => String(i18n.t(key, { ns: 'common' }));

function heldRead() {
  let complete!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => { complete = resolve; });
  return { response, complete };
}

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
}
