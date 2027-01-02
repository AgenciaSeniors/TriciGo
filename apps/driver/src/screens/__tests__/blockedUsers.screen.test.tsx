// ============================================================
// The blocked users screen when the list cannot load (TG-18).
//
// blockService.getBlockedUsers used to answer [] on any failure, so the screen
// said "No bloqueaste a nadie" to a person who had blocked someone. It now
// throws, and the screen shows an error with a retry. The server's text is
// English or technical ("canceling statement due to statement timeout"): the
// screen says it in the person's language instead.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import BlockedUsersScreen from '../../../app/profile/blocked-users';
import { headerTop, sideMargin } from '@tricigo/screen-test/brand-layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { SCREEN_HEADER_TOP } from '@tricigo/theme';

// Records className, which react-native-web drops, so the gutter can be read.
vi.mock('react-native', async (original) =>
  (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()));

const USER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const ANA = { blocked_id: '22222222-3333-4444-8555-666666666666', full_name: 'Ana López', avatar_url: null, reason: null, created_at: '2026-11-30T10:00:00Z' };
const TIMEOUT = 'canceling statement due to statement timeout';

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: USER.id, phone: USER.phone });
  useAuthStore.getState().setUser(USER as never);
});

describe('blocked users screen', () => {
  it('lists the people the user blocked', async () => {
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => json([ANA]));
    await renderScreen(BlockedUsersScreen);
    await waitFor(() => {
      if (!screenText().includes('Ana López')) throw new Error('list not shown yet');
    });
  });

  it('shows a translated error with a retry when the list cannot load, never an empty list', async () => {
    let calls = 0;
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => {
      calls += 1;
      return calls === 1 ? json({ code: '57014', message: TIMEOUT }, { status: 500 }) : json([ANA]);
    });
    await renderScreen(BlockedUsersScreen);
    // Shorter than the test's own 5 s, so a failure prints what the screen says.
    await waitFor(() => {
      if (!screenText().includes(tr('errors.generic'))) throw new Error(`no translated error; the screen says: ${screenText()}`);
    }, 3000);
    expect(screenText()).not.toContain(TIMEOUT);
    expect(screenText()).not.toContain(tr('block.no_blocked'));

    // ErrorState's retry (its default label) loads the list again.
    await press(getButton('Reintentar'));
    await waitFor(() => {
      if (!screenText().includes('Ana López')) throw new Error('list not shown after retry');
    });
  });
});

describe('screen gutter (TG-104)', () => {
  it('runs the cream page to the edges and keeps its content on the 20 pt gutter', async () => {
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => json([ANA]));
    await renderScreen(BlockedUsersScreen);
    await waitFor(() => getButton('Volver'));
    const back = getButton('Volver');
    expect(sideMargin(back)).toBe(20);
    let paper: HTMLElement | null = back;
    while (paper && paper.style.backgroundColor !== 'rgb(255, 251, 245)') paper = paper.parentElement;
    expect(paper).not.toBeNull();
    expect(sideMargin(paper!)).toBe(0);
  });
});

describe.each([0, 47, 59])('header height with a %i pt top inset (TG-104 R1-03)', (top) => {
  it('puts the header line SCREEN_HEADER_TOP below the safe area', async () => {
    setSafeAreaInsets({ top, bottom: 34 });
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => json([ANA]));
    await renderScreen(BlockedUsersScreen);
    await waitFor(() => getButton('Volver'));
    expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
  });
});
