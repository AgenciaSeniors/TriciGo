// ============================================================
// TG-457 (driver app): what opens by itself at the start waits for the opening.
//
// The keyboard and a Modal are windows of their own, drawn over the opening. On
// Eduardo's phone the keyboard of the login came up in the middle of it. (The login
// no longer opens it by itself, TG-7.)
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TextInput } from 'react-native';
import * as Notifications from 'expo-notifications';
import { advance, getField, queryAllButtons, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { Input } from '@tricigo/ui/Input';
import { openingEnds, openingStarts, resetMotionForTests } from '@tricigo/ui/motion';
import { NotificationPermissionSheet } from '@/components/NotificationPermissionSheet';
import { UpdateAvailableSheet } from '@/components/UpdateAvailableSheet';

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  TurboModuleRegistry: { get: () => null },
}));

const focused = () => document.activeElement;
let backend: FakeSupabase;

beforeEach(() => {
  resetMotionForTests();
  vi.useFakeTimers();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  // A newer version is in the store.
  backend.onPath('/rest/v1/platform_config', () => json({ value: '9.9.9' }));
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue(
    { status: 'denied', granted: false, canAskAgain: true } as never,
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the keyboard', () => {
  // The field of the login does not ask for it (login.screen.test.tsx): the code's, the name's and others do.
  const Page = () => <Input placeholder="uno" autoFocus />;

  it('a field that asks for the focus takes it when the opening has left, not under it', async () => {
    openingStarts();
    await renderScreen(Page);
    await advance(2000);
    expect(focused()).not.toBe(getField('uno'));

    await act(async () => { openingEnds(); });
    expect(focused()).toBe(getField('uno'));
  });

  it('with no opening on screen it takes it at once', async () => {
    await renderScreen(Page);
    expect(focused()).toBe(getField('uno'));
  });

  it('a field the person already touched keeps it', async () => {
    openingStarts();
    (TextInput as unknown as { State: Record<string, unknown> }).State.currentlyFocusedInput = () =>
      (focused() instanceof HTMLInputElement ? focused() : null);
    await renderScreen(() => (
      <>
        <Input placeholder="uno" autoFocus />
        <Input placeholder="dos" />
      </>
    ));
    await act(async () => { getField('dos').focus(); });
    await act(async () => { openingEnds(); });
    expect(focused()).toBe(getField('dos'));
    delete (TextInput as unknown as { State: Record<string, unknown> }).State.currentlyFocusedInput;
  });

  it('the screen still gets the field through its ref', async () => {
    const ref = { current: null as TextInput | null };
    await renderScreen(() => <Input ref={ref} placeholder="uno" />);
    await act(async () => { ref.current!.focus(); });
    expect(focused()).toBe(getField('uno'));
  });
});

describe('the sheets', () => {
  it.each([
    ['notifications', NotificationPermissionSheet, 'Ahora no'],
    ['a new version', UpdateAvailableSheet, 'Más tarde'],
  ] as const)('%s: not over the opening, and right after it', async (_name, Sheet, button) => {
    openingStarts();
    await renderScreen(Sheet as () => React.JSX.Element | null);
    await advance(5000);
    expect(queryAllButtons(button)).toHaveLength(0);

    await act(async () => { openingEnds(); });
    expect(queryAllButtons(button)).toHaveLength(1);
  });
});
