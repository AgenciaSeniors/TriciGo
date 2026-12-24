// TG-405: real BottomSheets and IME events. jsdom checks the content boundary;
// native caret/button visibility still needs an emulator check.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dimensions, Keyboard, Platform } from 'react-native';
import { getButton, getField, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { AddContactSheet } from '@/components/AddContactSheet';
import { DeleteAccountSheet } from '@/components/DeleteAccountSheet';
import { SubmitPoiSheet } from '@tricigo/ui';
import HelpScreen from '../../../app/profile/help';

const USER = '11111111-1111-4111-8111-111111111111';
const realOS = Platform.OS;
type Listener = (event: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

beforeEach(async () => {
  listeners.clear();
  vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
    const set = listeners.get(name) ?? new Set<Listener>();
    set.add(listener);
    listeners.set(name, set);
    return { remove: () => set.delete(listener) };
  }) as never);
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 800, scale: 2, fontScale: 1 });
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', req => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useAuthStore.setState({ user: { id: USER, role: 'driver' } as never });
  useDriverStore.setState({ profile: null });
  await backend.signIn({ id: USER });
});

afterEach(() => {
  (Platform as { OS: string }).OS = realOS;
  vi.restoreAllMocks();
});

const cases = [
  {
    name: 'submit place',
    open: async () => { await renderScreen(SubmitPoiSheet, {
      visible: true, onClose: vi.fn(), lat: 23.1352, lng: -82.3597,
      supabase: { rpc: vi.fn(async () => ({ data: null, error: null })) },
    }); },
    field: () => getField(tr('ui.submit_poi_sheet.name_placeholder')),
    action: () => getButton(tr('send')),
  },
  {
    name: 'support ticket',
    open: async () => {
      await renderScreen(HelpScreen);
      await press(await waitFor(() => getButton(tr('profile.help_create_ticket'))));
    },
    field: () => getField(tr('profile.help_description_placeholder')),
    action: () => getButton(tr('profile.help_submit_ticket')),
  },
  {
    name: 'trusted contact',
    open: async () => { await renderScreen(AddContactSheet, {
      visible: true, onClose: vi.fn(), onAdded: vi.fn(), userId: USER,
    }); },
    field: () => getField(tr('contact_sheet.email_placeholder')),
    action: () => getButton(tr('save')),
  },
  {
    name: 'delete account',
    open: async () => { await renderScreen(DeleteAccountSheet, { visible: true, onClose: vi.fn() }); },
    field: () => getField('ELIMINAR'),
    action: () => getButton(tr('profile.delete_account')),
  },
];

describe.each(['android', 'ios'])('text sheets with keyboard on %s (TG-405)', os => {
  it.each(cases)('$name reserves space for its field and primary action', async sheet => {
    (Platform as { OS: string }).OS = os;
    await sheet.open();
    const field = sheet.field();
    const action = sheet.action();
    const panel = field.closest<HTMLElement>('[data-testid="bottom-sheet-panel"]')!;
    expect(panel).not.toBeNull();
    expect(panel.contains(action)).toBe(true);
    const basePadding = panel.style.paddingBottom;
    await act(async () => field.focus());
    expect(document.activeElement).toBe(field);
    await act(async () => listeners.get('keyboardDidShow')?.forEach(listener => listener({
      endCoordinates: { screenX: 0, screenY: 500, width: 360, height: 300 },
    })));
    if (os === 'android') {
      // The field and action share the content ending above the keyboard.
      expect(800 - parseFloat(panel.style.paddingBottom)).toBeLessThanOrEqual(500);
      await act(async () => listeners.get('keyboardDidHide')?.forEach(listener => listener({})));
      expect(panel.style.paddingBottom).toBe(basePadding);
    } else {
      expect(panel.style.paddingBottom).toBe(basePadding);
    }
  });
});
