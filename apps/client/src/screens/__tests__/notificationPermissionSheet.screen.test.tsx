// ============================================================
// The rider's notification sheet shows the permission as it is when the sheet
// appears, not as it was 1.5 s earlier (TG-110).
//
// After sign-in, useNotificationSetup fires the OS permission prompt while the
// permission is undetermined. The sheet read the permission on mount, waited
// 1.5 s and appeared without reading it again, so someone who had just answered
// "No permitir" got a sheet offering "Activar notificaciones" instead of
// "Abrir Ajustes". These tests mount the real hook next to the sheet and answer
// the OS prompt at different moments. The driver app has the same sheet and the
// same tests (apps/driver/src/screens/__tests__).
// ============================================================

import { act } from 'react';
import { Linking } from 'react-native';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import {
  NotificationPermissionSheet,
  requestNotificationPermissionSheet,
} from '@/components/NotificationPermissionSheet';
import { useNotificationSetup } from '@/hooks/useNotifications';

const RIDER_ID = '00000000-0000-4000-8000-00000000c110';
const COOLDOWN_KEY = '@tricigo/notification_prompt_last_shown';
const SHOW_DELAY_MS = 1500;

// What the sheet's buttons and body read in Spanish. These keys have no entry in
// the locale files (the sheet passes a defaultValue), so `tr` cannot look them up.
const ENABLE = 'Activar notificaciones';
const OPEN_SETTINGS = 'Abrir Ajustes';
const SKIP = 'Ahora no';
const DENIED_BODY = 'Las notificaciones están desactivadas.';

type OsStatus = 'granted' | 'denied' | 'undetermined';

// ---- A fake OS permission -------------------------------------------------
let osStatus: OsStatus = 'undetermined';
let answerOsPrompt: ((status: OsStatus) => void) | null = null;
// Android (expo-modules-core PermissionsService) writes "asked" before the
// dialog shows, so getPermissionsAsync already reads 'denied' while it is up.
// iOS keeps 'undetermined' until the person answers.
let statusWhileDialogOpen: OsStatus = 'undetermined';

function snapshot(status: OsStatus): Notifications.NotificationPermissionsStatus {
  return {
    status,
    granted: status === 'granted',
    canAskAgain: status !== 'denied',
    expires: 'never',
  } as unknown as Notifications.NotificationPermissionsStatus;
}

/** The sheet is on screen: its "Ahora no" button is there. */
function sheetIsUp(): boolean {
  return queryAllButtons(SKIP).length === 1;
}

/** The app goes to the background or comes back to the front (react-native-web reads document.visibilityState). */
async function appTo(state: 'background' | 'active'): Promise<void> {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (state === 'active' ? 'visible' : 'hidden'),
  });
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await advance(0);
}

/** The person answers the OS dialog useNotificationSetup opened, and is back in the app. */
async function answerOsDialog(status: OsStatus): Promise<void> {
  expect(answerOsPrompt, 'the OS prompt was not opened').not.toBeNull();
  await act(async () => {
    answerOsPrompt!(status);
  });
  await appTo('active');
}

/** Sign-in done: the root mounts the push setup and the home screen mounts the sheet. */
function SignedInRider() {
  useNotificationSetup(RIDER_ID);
  return <NotificationPermissionSheet />;
}

function SheetOnly() {
  return <NotificationPermissionSheet />;
}

/** The booking screen's copy: it only opens on demand ("Avísame" with notifications off). */
function OnDemandSheet() {
  return <NotificationPermissionSheet autoPrompt={false} />;
}

const openSettings = vi.fn(async () => undefined);

beforeEach(() => {
  vi.useFakeTimers();
  osStatus = 'undetermined';
  statusWhileDialogOpen = 'undetermined';
  answerOsPrompt = null;
  vi.mocked(Notifications.getPermissionsAsync).mockImplementation(async () => snapshot(osStatus));
  vi.mocked(Notifications.requestPermissionsAsync).mockImplementation(
    () =>
      new Promise((resolve) => {
        osStatus = statusWhileDialogOpen;
        answerOsPrompt = (status) => {
          osStatus = status;
          answerOsPrompt = null;
          resolve(snapshot(status));
        };
      }),
  );
  // react-native-web's Linking has no openSettings.
  (Linking as unknown as { openSettings: typeof openSettings }).openSettings = openSettings;
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

afterEach(() => {
  delete (document as unknown as { visibilityState?: string }).visibilityState;
});

describe('rider notification sheet: the permission can change before it appears (TG-110)', () => {
  it('the OS prompt fires after sign-in while the permission is undetermined', async () => {
    await renderScreen(SignedInRider);
    await advance(0);
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('refused during the delay: the sheet appears with the Settings text and button', async () => {
    await renderScreen(SignedInRider);
    await advance(800);
    await answerOsDialog('denied');

    await advance(SHOW_DELAY_MS);
    expect(screenText()).toContain(tr('notifications.permission_title'));
    expect(screenText()).toContain(DENIED_BODY);
    expect(queryAllButtons(OPEN_SETTINGS)).toHaveLength(1);
    expect(queryAllButtons(ENABLE)).toHaveLength(0);
  });

  it('granted during the delay: no sheet, and its cooldown is not spent', async () => {
    await renderScreen(SignedInRider);
    await advance(800);
    await answerOsDialog('granted');

    await advance(SHOW_DELAY_MS * 2);
    expect(sheetIsUp()).toBe(false);
    expect(await AsyncStorage.getItem(COOLDOWN_KEY)).toBeNull();

    // Turned off later in Settings: the next launch still gets the sheet.
    osStatus = 'denied';
    await renderScreen(SheetOnly);
    await advance(SHOW_DELAY_MS);
    expect(queryAllButtons(OPEN_SETTINGS)).toHaveLength(1);
  });

  it('still undetermined when the sheet appears: it offers to turn notifications on', async () => {
    await renderScreen(SignedInRider);
    await advance(SHOW_DELAY_MS);

    expect(queryAllButtons(ENABLE)).toHaveLength(1);
    expect(queryAllButtons(OPEN_SETTINGS)).toHaveLength(0);
    expect(screenText()).not.toContain(DENIED_BODY);
  });

  it('refused after the sheet appeared: back in the app, the sheet switches to Settings', async () => {
    await renderScreen(SignedInRider);
    await advance(SHOW_DELAY_MS);
    expect(queryAllButtons(ENABLE)).toHaveLength(1);

    await answerOsDialog('denied');
    expect(queryAllButtons(OPEN_SETTINGS)).toHaveLength(1);
    expect(queryAllButtons(ENABLE)).toHaveLength(0);
    expect(screenText()).toContain(DENIED_BODY);
  });

  it('Android reads "denied" while the dialog is up; allowed after the sheet appeared: the sheet closes', async () => {
    statusWhileDialogOpen = 'denied';
    await renderScreen(SignedInRider);
    await advance(SHOW_DELAY_MS);
    expect(queryAllButtons(OPEN_SETTINGS)).toHaveLength(1);

    await answerOsDialog('granted');
    expect(sheetIsUp()).toBe(false);
    // Closed because the permission arrived, not answered: nothing to cool down.
    expect(await AsyncStorage.getItem(COOLDOWN_KEY)).toBeNull();
  });
});

describe('rider notification sheet: coming back from Settings (TG-110)', () => {
  it('turned on in Settings while the sheet was up: the sheet closes', async () => {
    osStatus = 'denied';
    await renderScreen(SheetOnly);
    await advance(SHOW_DELAY_MS);
    expect(queryAllButtons(OPEN_SETTINGS)).toHaveLength(1);

    await appTo('background');
    osStatus = 'granted';
    await appTo('active');
    expect(sheetIsUp()).toBe(false);
  });

  it('still off after coming back: the sheet stays as it was', async () => {
    osStatus = 'denied';
    await renderScreen(SheetOnly);
    await advance(SHOW_DELAY_MS);

    await appTo('background');
    await appTo('active');
    expect(queryAllButtons(OPEN_SETTINGS)).toHaveLength(1);
  });

  it('"Abrir Ajustes" opens Settings, spends the cooldown, and the sheet does not come back on return', async () => {
    osStatus = 'denied';
    await renderScreen(SheetOnly);
    await advance(SHOW_DELAY_MS);

    await press(getButton(OPEN_SETTINGS));
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(sheetIsUp()).toBe(false);
    expect(await AsyncStorage.getItem(COOLDOWN_KEY)).not.toBeNull();

    await appTo('background');
    await appTo('active');
    await advance(SHOW_DELAY_MS);
    expect(sheetIsUp()).toBe(false);
  });

  it('a sheet that was answered keeps its 7-day cooldown', async () => {
    osStatus = 'denied';
    const first = await renderScreen(SheetOnly);
    await advance(SHOW_DELAY_MS);
    await press(getButton(SKIP));
    await first.unmount();

    await renderScreen(SheetOnly);
    await advance(SHOW_DELAY_MS * 2);
    expect(sheetIsUp()).toBe(false);
  });
});

describe('rider notification sheet: opened on demand ("Avísame") (TG-110)', () => {
  it('never opens by itself, and opens with the Settings button when asked', async () => {
    osStatus = 'denied';
    await renderScreen(OnDemandSheet);
    await advance(SHOW_DELAY_MS * 2);
    expect(sheetIsUp()).toBe(false);

    await act(async () => {
      requestNotificationPermissionSheet();
    });
    expect(queryAllButtons(OPEN_SETTINGS)).toHaveLength(1);
  });

  it('turned on in Settings while it was up: it closes on return', async () => {
    osStatus = 'denied';
    await renderScreen(OnDemandSheet);
    await act(async () => {
      requestNotificationPermissionSheet();
    });
    expect(sheetIsUp()).toBe(true);

    await appTo('background');
    osStatus = 'granted';
    await appTo('active');
    expect(sheetIsUp()).toBe(false);
  });
});
