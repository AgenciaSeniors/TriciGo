// ============================================================
// Rider app: the icons of the inbox are all orange (Eduardo, 2026-12-23).
//
// They were green, blue, purple, red and grey, colours kept for states, and two of them were
// under 3:1. What a notice is about is said by its drawing and its title, and an unread one by its
// weight and its dot. Measured on what the screen draws, in both themes.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupScreens, getButton, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { NOTIFICATION_TYPES } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import { blend, contrast, toHex } from '@/__tests__/contrast';
import NotificationsScreen from '../../../app/notifications/index';

let scheme: 'light' | 'dark' = 'light';
vi.mock('nativewind', async (importOriginal) => ({
  ...await importOriginal<typeof import('nativewind')>(),
  useColorScheme: () => ({ colorScheme: scheme, setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
}));
// The phone and NativeWind can answer differently (TG-358): the page follows NativeWind.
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

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', is_active: true } as const;

/** One notice of each type the server can store, and one of a type this app does not know yet. */
const TYPES = [...NOTIFICATION_TYPES, 'a_type_from_the_future'];
const INBOX = TYPES.map((type, i) => ({
  id: `n-${type}`,
  user_id: RIDER.id,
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
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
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

/** What is behind the box: the page, and the tint of an unread row (orange-50 at 50 %, orange-950 at 30 %) over it. */
const ROWS = {
  light: [cubanLight.bg.paper, blend('#fff7ed', 0.5, cubanLight.bg.paper)],
  dark: [cubanDark.bg.paper, blend('#431407', 0.3, cubanDark.bg.paper)],
};

/** The box as it is seen: a transparent one lets the row through. */
function seen(box: string, row: string): string {
  const alpha = /^rgba\(.*,\s*([\d.]+)\)$/.exec(box)?.[1];
  return alpha === undefined ? toHex(box) : blend(toHex(box), Number(alpha), row);
}

describe.each([
  ['light', '#ff4d00', 'rgb(255, 243, 237)'],
  ['dark', '#ff6d38', 'rgba(255, 77, 0, 0.15)'],
] as const)('the inbox icons in the %s theme', (theme, color, box) => {
  beforeEach(() => { scheme = theme; });

  it('every type is drawn in the brand orange on the same soft orange box', async () => {
    const drawn = await rows();
    expect(drawn.map((r) => [r.type, r.color, r.box, r.shape, r.size])).toEqual(
      TYPES.map((type) => [type, color, box, '36px x 36px, 11px', '20']),
    );
  });

  it('the icon has 3:1 or more on its box, on a read and on an unread row', async () => {
    const low = (await rows()).flatMap((r) => ROWS[theme].map((row) => [r.type, contrast(r.color, seen(r.box, row))] as const))
      .filter(([, ratio]) => ratio < 3);
    expect(low).toEqual([]);
  });
});

describe('without the colour', () => {
  it('two notices about different things never share a drawing', async () => {
    const drawings = Object.fromEntries((await rows()).map((r) => [r.type, r.drawing]));
    // Same subject, same drawing.
    const same = [
      ['ride', 'ride_offer', 'ride_matching'],
      ['proximity', 'ride_updates'],
      ['wallet_recharge', 'wallet_credit'],
      ['announcement', 'campaign'],
      ['blog', 'news'],
      ['promo', 'partner_coupon'],
      ['system', 'a_type_from_the_future'],
    ];
    const subjects = TYPES.map((type) => same.find((group) => group.includes(type))?.[0] ?? type);
    const bySubject = new Map(subjects.map((subject) => [subject, drawings[subject]!]));
    for (const group of same) expect(new Set(group.map((type) => drawings[type])).size, group.join()).toBe(1);
    expect(new Set(bySubject.values()).size).toBe(bySubject.size);
    // Both are a mark inside a circle: at 20 dp and in one colour nobody tells them apart.
    expect(drawings.dispute_update).not.toBe('Ionicons:alert-circle');
  });

  it("support's answer has its own drawing, and a type that no table knows the one of the system", async () => {
    const row = (type: string, data: unknown = null) =>
      ({ ...INBOX[0]!, id: `x-${type}-${String(!!data)}`, type, title: data ? 'Soporte' : `Aviso ${type}`, data }) as never;
    inbox = [
      row('system', { type: 'support_ticket', ticket_id: 'd7320000-0000-4000-8000-000000000001' }),
      row('system'), row('constructor'), row('__proto__'),
    ];
    await renderScreen(NotificationsScreen);
    const drawing = async (title: string) =>
      (await waitFor(() => getButton(`${title}: Texto`))).querySelector<HTMLElement>('[data-icon]')!.dataset.icon;
    expect(await drawing('Soporte')).toBe('Ionicons:help-buoy');
    for (const type of ['system', 'constructor', '__proto__']) expect(await drawing(`Aviso ${type}`), type).toBe('Ionicons:information-circle');
  });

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
});
