// ============================================================
// Editar flota: the message says what happened and has room to show (TG-73).
// The layout itself is native (Yoga); here the block's flex basis is checked:
// with a basis of 0 the texts got a height of 0 and the icon covered the title.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import EditFleetScreen from '../../../app/profile/edit-fleet';
import { useDriverStore } from '@/stores/driver.store';

const USER = '00000000-0000-4000-8000-00000000d001';
const D = { ns: 'driver' };
let backend: FakeSupabase;

function expectRoomForTexts(title: string) {
  const style = getComputedStyle(getByText(title).parentElement!);
  expect(style.flexGrow).toBe('1');
  expect(style.flexBasis).toBe('auto');
  // And it gives way when the room is short (the chat's input bar with the keyboard open).
  expect(style.flexShrink).toBe('1');
}

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: USER });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  useDriverStore.setState({ profile: { id: 'drv-1', user_id: USER } as never });
});

describe('driver Editar flota', { timeout: 30_000 }, () => {
  it('a failed load says so under the title, and the retry loads again', async () => {
    backend.onPath('/rest/v1/', () => json({ message: 'boom' }, { status: 500 }));
    await renderScreen(EditFleetScreen);
    await waitFor(() => expect(screenText()).toContain(tr('fleet.load_error_title', D)));
    expect(screenText()).toContain(tr('fleet.load_error_body', D));
    expectRoomForTexts(tr('fleet.load_error_title', D));

    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    await press(getButton(tr('retry')));
    await waitFor(() => expect(screenText()).toContain(tr('fleet.edit_no_fleet_title', D)));
  });

  it('without a fleet it says there is none, instead of blaming the connection', async () => {
    await renderScreen(EditFleetScreen);
    await waitFor(() => expect(screenText()).toContain('No tienes una flota para editar'));
    expect(screenText()).toContain(tr('fleet.edit_no_fleet_body', D));
    expect(screenText()).not.toContain(tr('fleet.load_error_body', D));
    expect(queryAllButtons(tr('retry'))).toHaveLength(0);
  });
});
