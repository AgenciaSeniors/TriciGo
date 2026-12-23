// TG-331. The real lost-item service talks only to the screen test backend.
// The first PATCH fails before the fake backend accepts anything.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, restRowsResponse, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import DriverLostItemScreen from '../../../app/trip/lost-item/[id]';

const driver = '00000000-0000-4000-8000-000000000331';
const report = {
  id: '00000000-0000-4000-8000-000000000332',
  ride_id: '00000000-0000-4000-8000-000000000333',
  driver_id: driver,
  description: 'Item 331',
  category: 'phone',
  status: 'reported',
  driver_found: null,
};
const label = (key: string) => String(i18n.t('lost_found.' + key, { ns: 'driver' }));
const field = (key: string) => getField(key === 'return_fee_label' ? '0' : label(key));
const reply = { response_placeholder: '  Test 331  ' };
const arrangement = { return_fee_label: '35', return_location_label: 'Gate 4', return_notes_label: 'Test 332' };
const agreed = { status: 'return_arranged', return_fee_cup: 35, return_location: 'Gate 4', return_notes: 'Test 332' };
const scenarios = [
  {
    action: 'found_item', initial: report, fields: reply,
    patch: { status: 'found', driver_found: true, driver_response: 'Test 331' },
  },
  {
    action: 'not_found_item', initial: report, fields: reply,
    patch: { status: 'not_found', driver_found: false, driver_response: 'Test 331' },
  },
  {
    action: 'arrange_return', initial: { ...report, status: 'found', driver_found: true },
    fields: arrangement, patch: agreed,
  },
  {
    action: 'mark_returned', initial: { ...report, ...agreed, driver_found: true },
    fields: {}, patch: { status: 'returned', resolved_by: driver, resolved_at: expect.any(String) },
  },
];

async function openReport(initial: { status: string; category: string }) {
  const backend = installFakeSupabase();
  const attempts: FakeRequest[] = [];
  backend.onPath('/rest/v1/lost_items', req => {
    if (req.method === 'GET') return restRowsResponse(req, [initial]);
    attempts.push(req);
    if (attempts.length === 1) throw new TypeError('Network request failed');
    return restRowsResponse(req, [{ ...initial, ...(req.body as object) }]);
  });
  setSearchParams({ id: report.ride_id });
  await renderScreen(DriverLostItemScreen);
  await waitFor(() => getByText(report.description));
  expect(screenText()).toContain(label('status_' + initial.status));
  return attempts;
}

describe.each(['es', 'en', 'pt'])('lost item submissions in %s', language => {
  beforeEach(async () => {
    await i18n.changeLanguage(language);
    useAuthStore.setState({ user: { id: driver } as never });
    vi.mocked(Alert.alert).mockClear();
  });

  afterEach(async () => {
    await act(async () => {
      useAuthStore.setState({ user: null });
      await i18n.changeLanguage('es');
    });
  });

  it.each(scenarios)('preserves the form and retries $action only on request', async ({ action, initial, fields, patch }) => {
    const attempts = await openReport(initial);
    for (const [key, text] of Object.entries(fields)) {
      await typeInto(field(key), text);
    }

    await press(getButton(label(action)));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
    expect(attempts).toHaveLength(1);
    expect(screenText()).toContain(label('status_' + initial.status));
    for (const [key, text] of Object.entries(fields)) {
      expect(field(key).value).toBe(text);
    }

    await press(getButton(label(action)));
    await waitFor(() => expect(screenText()).toContain(label('status_' + patch.status)));
    expect(queryAllButtons(label(action))).toHaveLength(0);
    expect(attempts).toHaveLength(2);
    for (const attempt of attempts) {
      expect(attempt.method).toBe('PATCH');
      expect(new URLSearchParams(attempt.path.split('?')[1]).get('id')).toBe('eq.' + report.id);
      expect(attempt.body).toEqual(patch);
    }
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  describe('notice and category', () => {
    it.each(scenarios)('keeps technical details out of the $action notice', async ({ action, initial }) => {
      await openReport(initial);
      await press(getButton(label(action)));
      await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
      const [, message] = vi.mocked(Alert.alert).mock.calls[0]!;
      expect(message).toBe(label('submission_failed'));
      expect(message).not.toContain('lost_found.');
      expect(message).not.toMatch(/TypeError|Network request failed|Failed to fetch|errors\./i);
    });

    it.each(['phone', 'keys', 'wallet', 'bag', 'clothing', 'electronics', 'documents', 'other', 'unknown'])('names the %s category separately from status', async category => {
      await openReport({ ...report, category });
      const name = String(i18n.t('lost_found.category_' + (category === 'unknown' ? 'other' : category), { ns: 'rider' }));
      expect(screenText()).toContain(name);
    });
  });
});
