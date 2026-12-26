// ============================================================
// TG-104, point 5 of the Android run of 18/12, and decision D26: on the phone the
// rider's Perfil draws ProfileRow, not MenuRow, so its icons were still in five
// colours after the menus changed. The tab now has one icon box, with green only
// on Seguridad and amber only on Referidos; its title in the brand type; and one
// 20 pt gutter with 14 pt on top (it had 16 pt and the title in the text font).
// The native screen and the Expo web one are checked against the same table.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { getButton, getByText, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { sideMargin } from '@tricigo/screen-test/brand-layout';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { colors, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { themeStore } from '@/stores/theme.store';
import ProfileScreen from '../../../app/(tabs)/profile';

// Records className, which react-native-web drops, so the margins can be read.
vi.mock('react-native', async (original) =>
  (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()));
vi.mock('@expo/vector-icons', async () => {
  const { createElement } = await import('react');
  const Icon = ({ name, color }: { name?: string; color?: string }) =>
    createElement('span', { 'data-icon': name ?? '', 'data-color': color, 'aria-hidden': true });
  return { Ionicons: Icon, MaterialCommunityIcons: Icon };
});

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
  role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const os = Platform.OS;
const pt = (v: string) => parseFloat(v) || 0;

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  themeStore.getState().setMode('light');
  await backend.signIn(RIDER as never);
  useAuthStore.setState({ user: RIDER as never, isLoading: false });
});
afterEach(() => { (Platform as { OS: string }).OS = os; });

async function showProfile() {
  await renderScreen(ProfileScreen);
  await waitFor(() => expect(screenText()).toContain('Pasajera Prueba'));
}

const ORANGE = colors.primary[500];
const GREEN = colors.success.DEFAULT;
const AMBER = colors.warning.DEFAULT;
/** Every row of the menu and the colour of its icon. */
const SHARED: [string, string][] = [
  [tr('profile.edit_profile'), ORANGE],
  [tr('profile.saved_locations'), ORANGE],
  [tr('devices.title'), ORANGE],
  [tr('profile.corporate'), ORANGE],
  [tr('profile.settings'), ORANGE],
  [tr('profile.referral_title'), AMBER],
  [tr('profile.help'), ORANGE],
  [tr('profile.blog'), ORANGE],
  [tr('profile.about'), ORANGE],
];
const PHONE: [string, string][] = [...SHARED, [tr('trusted_contacts.title'), ORANGE], [tr('safety.title'), GREEN]];
const WEB: [string, string][] = [...SHARED, [tr('profile.trusted_contacts'), ORANGE], [tr('profile.safety'), GREEN], [tr('profile.support'), ORANGE]];

/** The row's icon: the colour and the box it sits in. */
function rowIcon(label: string) {
  // The hero's pencil has the same name as «Editar perfil»: the row is the one that shows it.
  const row = queryAllButtons(label).find((b) => b.textContent?.includes(label))!;
  const icon = row.querySelector<HTMLElement>('[data-icon]')!;
  const { width, height } = icon.parentElement!.style;
  return { color: icon.getAttribute('data-color')!.toUpperCase(), box: [width, height] };
}

describe.each([['on the phone', 'android', PHONE], ['on Expo web', 'web', WEB]] as const)('rider Perfil %s (TG-104, D26)', { timeout: 30_000 }, (_name, platform, rows) => {
  beforeEach(() => { (Platform as { OS: string }).OS = platform; });

  it('has one icon box, in orange unless the colour says something', async () => {
    await showProfile();
    const read = rows.map(([label]) => [label, rowIcon(label)]);
    expect(read).toEqual(rows.map(([label, color]) => [label, { color: color.toUpperCase(), box: ['38px', '38px'] }]));
  });

  it('writes its title in the brand type, on the 20 pt gutter', async () => {
    await showProfile();
    const title = getByText(tr('profile.title'));
    const { fontFamily, fontSize, letterSpacing } = title.style;
    expect([fontFamily, fontSize, letterSpacing]).toEqual(['BricolageGrotesque_700Bold', '24px', '-0.5px']);
    expect(sideMargin(title)).toBe(SCREEN_GUTTER);
  });
});

describe('rider Perfil on the phone: margins (TG-104)', { timeout: 30_000 }, () => {
  it('starts 14 pt below the safe area, and its cards on the same gutter', async () => {
    await showProfile();
    const title = getByText(tr('profile.title'));
    expect(pt(title.parentElement!.style.paddingTop)).toBe(SCREEN_HEADER_TOP);
    expect(sideMargin(getButton(tr('trusted_contacts.title')))).toBe(SCREEN_GUTTER);
    expect(sideMargin(getButton(tr('auth.logout')))).toBe(SCREEN_GUTTER);
  });
});
