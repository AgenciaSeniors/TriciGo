// ============================================================
// Driver app: the icons of the inbox are all orange (Eduardo, 2026-12-23).
//
// The same table and the same box as the rider's inbox (@tricigo/ui/NotificationIcon). This page is
// light whatever the phone's theme is, so its icons are the light ones too: with the dark box they
// would be brown squares on white. Measured on what the screen draws.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupScreens, getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { NOTIFICATION_TYPES } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import { blend, contrast, toHex } from '../../../../client/src/__tests__/contrast';
import NotificationsScreen from '../../../app/notifications/index';

let scheme: 'light' | 'dark' = 'light';
vi.mock('nativewind', async (importOriginal) => ({
  ...await importOriginal<typeof import('nativewind')>(),
  useColorScheme: () => ({ colorScheme: scheme, setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
}));
vi.mock('@expo/vector-icons', async (importOriginal) => {
  const { createElement } = await import('react');
  const set = (family: string) => ({ name, color, size }: { name: string; color: string; size: number }) =>
    createElement('span', { 'data-icon': `${family}:${name}`, 'data-size': size, style: { color } });
  return {
    ...await importOriginal<typeof import('@expo/vector-icons')>(),
    Ionicons: set('Ionicons'),
    MaterialCommunityIcons: set('MaterialCommunityIcons'),
  };
});

const DRIVER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor Prueba', role: 'driver', level: 'bronce', is_active: true, email: null, avatar_url: null } as const;

/** One notice of each type the server can store, and one of a type this app does not know yet. */
const TYPES = [...NOTIFICATION_TYPES, 'a_type_from_the_future'];
const INBOX = TYPES.map((type, i) => ({
  id: `n-${type}`,
  user_id: DRIVER.id,
  type,
  title: `Aviso ${type}`,
  body: 'Texto',
  data: null,
  read: i % 2 === 0,
  created_at: new Date().toISOString(),
}));

/** The list draws ten rows at first: the types are read in pages it draws whole. */
const PAGE = 8;

let backend: FakeSupabase;
let inbox: typeof INBOX;

beforeEach(async () => {
  scheme = 'light';
  inbox = INBOX.slice(0, PAGE);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, inbox));
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
});

/**
 * jsdom goes over every rule of the page to work out one style (50 ms here, 300 ms on a busy
 * runner), and there is one box per type. Boxes with the same classes and inline style share it.
 */
function boxStyles() {
  const known = new Map<string, { color: string; shape: string }>();
  return (box: HTMLElement) => {
    const key = `${box.className}|${box.getAttribute('style')}`;
    let style = known.get(key);
    if (!style) {
      const { backgroundColor, width, height, borderTopLeftRadius } = getComputedStyle(box);
      style = { color: backgroundColor, shape: `${width} x ${height}, ${borderTopLeftRadius}` };
      known.set(key, style);
    }
    return style;
  };
}

async function rows() {
  const drawn = [];
  const styleOf = boxStyles();
  for (let from = 0; from < INBOX.length; from += PAGE) {
    inbox = INBOX.slice(from, from + PAGE);
    useNotificationStore.getState().reset();
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton(`${inbox[0]!.title}: Texto`));
    for (const { type, title } of inbox) {
      const icon = getButton(`${title}: Texto`).querySelector<HTMLElement>('[data-icon]')!;
      const box = styleOf(icon.parentElement!);
      drawn.push({
        type,
        drawing: icon.dataset.icon!,
        size: icon.dataset.size,
        color: toHex(icon.style.color),
        box: box.color,
        shape: box.shape,
      });
    }
    await cleanupScreens();
  }
  return drawn;
}

/** What is behind the box: the page (`lightPrimary`), and the white card of an unread notice. */
const ROWS = ['#f8fafc', '#ffffff'];

/** The box as it is seen: a transparent one lets the row through. */
function seen(box: string, row: string): string {
  const alpha = /^rgba\(.*,\s*([\d.]+)\)$/.exec(box)?.[1];
  return alpha === undefined ? toHex(box) : blend(toHex(box), Number(alpha), row);
}

describe.each(['light', 'dark'] as const)('the inbox icons with the phone in the %s theme', (theme) => {
  const [color, box] = ['#ff4d00', 'rgb(255, 243, 237)'];
  beforeEach(() => { scheme = theme; });

  it('every type is drawn in the brand orange on the same soft orange box', async () => {
    const drawn = await rows();
    expect(drawn.map((r) => [r.type, r.color, r.box, r.shape, r.size])).toEqual(
      TYPES.map((type) => [type, color, box, '36px x 36px, 11px', '20']),
    );
  });

  it('the icon has 3:1 or more on its box, on a read and on an unread row', async () => {
    const low = (await rows()).flatMap((r) => ROWS.map((row) => [r.type, contrast(r.color, seen(r.box, row))] as const))
      .filter(([, ratio]) => ratio < 3);
    expect(low).toEqual([]);
  });
});

describe('without the colour', () => {
  it('an unread notice has a heavier title and a dot', async () => {
    await renderScreen(NotificationsScreen);
    const marks = async (type: string) => {
      const row = await waitFor(() => getButton(`Aviso ${type}: Texto`));
      const title = Array.from(row.querySelectorAll('*')).find((el) => el.textContent === `Aviso ${type}` && !el.children.length)!;
      return { weight: Number(getComputedStyle(title).fontWeight), dots: row.querySelectorAll('[data-testid="unread-dot"]').length };
    };
    expect(await marks(INBOX.find((n) => n.read)!.type)).toEqual({ weight: 400, dots: 0 });
    expect(await marks(INBOX.find((n) => !n.read)!.type)).toEqual({ weight: 600, dots: 1 });
  });

  it('a screen reader says that it is unread, and stops when the row on screen is read', async () => {
    await renderScreen(NotificationsScreen);
    const name = `Aviso ${INBOX.find((n) => !n.read)!.type}: Texto`;
    const row = await waitFor(() => getButton(name));
    expect(row.getAttribute('aria-valuetext')).toBe('No leída');

    await press(getByText(tr('notifications.mark_all_read', { ns: 'driver' })));
    // An empty text, not a missing one: without the key, Android keeps saying the last one.
    await waitFor(() => expect(row.getAttribute('aria-valuetext')).toBe(''));
    expect(getButton(name)).toBe(row);
  });
});

describe('an offer', () => {
  it('shows the vehicle its data names, and a ride when it names none', async () => {
    const offer = (service: string | null) => ({ ...INBOX[0]!, id: `n-${service}`, type: 'ride_offer', title: `Oferta ${service}`, data: service ? { service_type: service } : null });
    inbox = [offer('triciclo_basico'), offer('moto_standard'), offer('auto_confort'), offer('mensajeria'), offer(null)] as unknown as typeof INBOX;
    await renderScreen(NotificationsScreen);
    const drawing = async (title: string) =>
      (await waitFor(() => getButton(`${title}: Texto`))).querySelector<HTMLElement>('[data-icon]')!.dataset.icon;
    expect(await drawing('Oferta triciclo_basico')).toBe('MaterialCommunityIcons:rickshaw');
    expect(await drawing('Oferta moto_standard')).toBe('MaterialCommunityIcons:motorbike');
    expect(await drawing('Oferta auto_confort')).toBe('Ionicons:car');
    expect(await drawing('Oferta mensajeria')).toBe('Ionicons:map');
    expect(await drawing('Oferta null')).toBe('Ionicons:map');
  });
});
