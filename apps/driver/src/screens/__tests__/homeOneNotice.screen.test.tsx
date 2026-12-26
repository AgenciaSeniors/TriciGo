// ============================================================
// Driver home: one notice at a time (TG-110 point 4).
//
// Three notices stacked on the sheet, with titles in amber (1.9:1), red (3.2:1)
// and blue (3.2:1). Now the sheet shows the one that blocks the most
// (HOME_NOTICE_ORDER), and every text of a notice reads at 4.5:1 or more in both
// themes.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { Animated } from 'react-native';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { contrast, over, parseColor } from './support/nativewindColors';
import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { HOME_NOTICE_ORDER } from '@/utils/homeNotice';

const scheme = vi.hoisted(() => ({ value: 'light' as 'light' | 'dark' }));
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useColorScheme: () => scheme.value,
}));

const D = { ns: 'driver' };
const notices = () => [...document.querySelectorAll('[role="alert"]')];

const noop = vi.fn();
const base: HomeBottomSheetProps = {
  isOnline: false, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
  needsSelfieCheck: false, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: false,
  todayEarnings: { amount: 0, trips: 0 }, yesterdayEarnings: null, userName: 'Triciclo',
  navCountdown: null, nearestHotZone: null, nearestHotspot: null,
  fatigueLevel: 'none', sessionHours: 0,
  onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
  onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
  onResendEmailLink: noop, onDismissEmailNotice: noop,
  ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
};
const Sheet = (p: HomeBottomSheetProps) => <HomeBottomSheet {...p} />;

/** Every notice the props can turn on, offline. */
const allOffline: HomeBottomSheetProps = {
  ...base,
  isIneligible: true, notificationsBlocked: true, needsSelfieCheck: true,
  systemDropTime: '16:50', offerPauseTime: '17:30',
  whatsappGroupUrl: 'https://chat.whatsapp.com/x',
  emailNotice: { email: 'chofer@example.com', linkSent: false, resending: false },
};
const allOnline: HomeBottomSheetProps = {
  ...allOffline, isOnline: true, locationMissing: 'missing',
  navCountdown: 5, nearestHotZone: { lat: 23.1, lng: -82.3, distance: 2 },
  fatigueLevel: 'firm', sessionHours: 9,
};

/** The title each notice shows, to tell which one is on screen. */
const TITLES: Record<string, string> = {
  ineligible: tr('home.ineligible_banner', D),
  notifications: tr('home.notifications_blocked_title', D),
  location: tr('home.location_unavailable_title', D),
  selfie: tr('verification.selfie_required', D),
  offerPause: tr('home.offer_pause_title', { ...D, time: '17:30' }),
  systemDrop: tr('home.system_drop_title', { ...D, time: '16:50' }),
  autoNav: tr('home.high_demand_zone', { ...D, seconds: 5 }),
  fatigue: tr('home.fatigue_firm_title', { ...D, hours: 9 }),
  email: tr('email_notice.title', { ns: 'common' }),
  whatsapp: tr('home.whatsapp_group_title', D),
};

/** Turn off, one by one, the notice on screen: the next one in the order shows. */
const OFF: Record<string, Partial<HomeBottomSheetProps>> = {
  ineligible: { isIneligible: false },
  notifications: { notificationsBlocked: false },
  location: { locationMissing: null },
  selfie: { needsSelfieCheck: false },
  offerPause: { offerPauseTime: null },
  systemDrop: { systemDropTime: null },
  autoNav: { navCountdown: null },
  fatigue: { fatigueLevel: 'none' },
  email: { emailNotice: null },
  whatsapp: { whatsappGroupUrl: null },
};

describe('home: one notice at a time', () => {
  it.each([
    ['offline', allOffline],
    ['online', allOnline],
    ['on a break', { ...allOnline, isOnBreak: true }],
  ] as const)('%s, with every notice on, the sheet shows one', async (_, props) => {
    await renderScreen(Sheet, props);
    expect(notices()).toHaveLength(1);
    expect(notices()[0]!.textContent).toContain(TITLES.ineligible);
  });

  it('the notice shown is the next one in HOME_NOTICE_ORDER as each is cleared', async () => {
    let props: HomeBottomSheetProps = { ...allOnline, isOnline: true };
    const seen: string[] = [];
    // 'connection' needs the network down (homeNoticeOrder.screen.test.tsx covers it).
    for (const key of HOME_NOTICE_ORDER.filter((k) => k !== 'connection')) {
      // systemDrop only shows offline, the online-only ones only online.
      const offline = key === 'systemDrop' || key === 'email' || key === 'whatsapp';
      const view = await renderScreen(Sheet, { ...props, isOnline: !offline });
      expect(notices(), key).toHaveLength(1);
      expect(notices()[0]!.textContent, key).toContain(TITLES[key]);
      seen.push(key);
      await view.unmount();
      props = { ...props, ...OFF[key] };
    }
    expect(seen).toEqual(HOME_NOTICE_ORDER.filter((k) => k !== 'connection'));
  });
});

describe('home: every text of a notice reads at 4.5:1', () => {
  it.each(['light', 'dark'] as const)('%s theme', async (theme) => {
    scheme.value = theme;
    const paper = parseColor((theme === 'dark' ? cubanDark : cubanLight).bg.paper)!;
    const cases: [string, HomeBottomSheetProps][] = [
      ['danger', { ...base, notificationsBlocked: true }],
      ['warning', { ...base, systemDropTime: '16:50' }],
      ['info', { ...base, whatsappGroupUrl: 'https://chat.whatsapp.com/x' }],
    ];
    for (const [variant, props] of cases) {
      const view = await renderScreen(Sheet, props);
      const notice = notices()[0] as HTMLElement;
      const bg = over(parseColor(getComputedStyle(notice).backgroundColor)!, paper);
      const texts = [...notice.querySelectorAll('div[dir="auto"]')].filter((el) => el.textContent);
      expect(texts.length, variant).toBeGreaterThan(1);
      for (const el of texts) {
        const color = parseColor(getComputedStyle(el).color)!;
        expect(contrast(color, bg), `${theme} ${variant}: ${el.textContent}`).toBeGreaterThanOrEqual(4.5);
      }
      await view.unmount();
    }
    scheme.value = 'light';
  });
});

/** The opacity an element is painted with: its own and every ancestor's, up to the notice. */
function effectiveOpacity(el: Element, stop: Element): number {
  let alpha = 1;
  for (let node: Element | null = el; node && node !== stop.parentElement; node = node.parentElement) {
    const o = parseFloat(getComputedStyle(node).opacity || '1');
    if (Number.isFinite(o)) alpha *= o;
  }
  return alpha;
}

// TG-110 round 1, B9: a disabled action ("Buscando tu ubicación…", the selfie while it loads,
// "Reenviar enlace" while it sends) was drawn at opacity 0.5: 3.3:1 in the light theme.
describe('home: a notice action that is waiting still reads at 4.5:1', () => {
  it.each(['light', 'dark'] as const)('%s theme', async (theme) => {
    scheme.value = theme;
    const paper = parseColor((theme === 'dark' ? cubanDark : cubanLight).bg.paper)!;
    const cases: [string, HomeBottomSheetProps, string][] = [
      ['location retrying', { ...base, isOnline: true, locationMissing: 'retrying', onRetryLocation: noop },
        tr('home.location_retrying', D)],
      ['selfie loading', { ...base, needsSelfieCheck: true, selfieLoading: true }, tr('verification.take_selfie', D)],
      ['e-mail resending', { ...base, emailNotice: { email: 'chofer@example.com', linkSent: false, resending: true } },
        tr('email_notice.resend', { ns: 'common' })],
    ];
    for (const [name, props, label] of cases) {
      const view = await renderScreen(Sheet, props);
      const notice = notices()[0] as HTMLElement;
      const bg = over(parseColor(getComputedStyle(notice).backgroundColor)!, paper);
      const button = [...notice.querySelectorAll('[role="button"]')].find((el) => el.textContent === label) as HTMLElement;
      expect(button, name).toBeTruthy();
      expect(button.getAttribute('aria-disabled'), name).toBe('true');
      const text = [...button.querySelectorAll('div[dir="auto"]')].find((el) => el.textContent === label) ?? button;
      const color = parseColor(getComputedStyle(text).color)!;
      const painted = over({ ...color, a: color.a * effectiveOpacity(text, notice) }, bg);
      expect(contrast(painted, bg), `${theme} ${name}`).toBeGreaterThanOrEqual(4.5);
      await view.unmount();
    }
    scheme.value = 'light';
  });
});

// ============================================================
// TG-110 m3 B6: on a 320×480 phone (416 pt above the tab bar, 84 pt header) the auto-navigation
// countdown is suspended: it would hide the day's numbers. It then must not take the one notice
// slot: the next notice in the order shows, and the host is never told the countdown is shown
// (so it never counts nor opens the navigation app).
// ============================================================
describe('m3 B6: a suspended auto-navigation leaves the slot to the next notice', () => {
  const small: HomeBottomSheetProps = {
    ...base, isOnline: true, containerHeight: 416, topInset: 84,
    navCountdown: 10, nearestHotZone: { lat: 23.1, lng: -82.3, distance: 2 },
  };
  it.each([
    ['firm fatigue', { fatigueLevel: 'firm', sessionHours: 9 }, tr('home.fatigue_firm_title', { ...D, hours: 9 })],
    ['soft fatigue', { fatigueLevel: 'soft', sessionHours: 5 }, tr('home.fatigue_soft_title', { ...D, hours: 5 })],
    ['the WhatsApp group', { whatsappGroupUrl: 'https://chat.whatsapp.com/x' }, TITLES.whatsapp],
    ['the e-mail, on a break', { isOnBreak: true, emailNotice: { email: 'chofer@example.com', linkSent: false, resending: false } }, TITLES.email],
  ] as const)('%s', async (_, extra, title) => {
    const shown: Array<string | null> = [];
    await renderScreen(Sheet, { ...small, ...(extra as Partial<HomeBottomSheetProps>), onNoticeShown: (k) => shown.push(k) });
    expect(notices()).toHaveLength(1);
    expect(notices()[0]!.textContent).toContain(title);
    expect(document.querySelector('[data-testid="home-auto-nav"]')).toBeNull();
    expect(shown).not.toContain('autoNav');
  });
});
