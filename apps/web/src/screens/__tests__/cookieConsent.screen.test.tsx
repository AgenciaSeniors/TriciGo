// ============================================================
// The cookie banner (components/CookieConsent.tsx), TG-16.
//
// Without an answer the banner shows and PostHog is not started. "Solo
// esenciales" never starts it; "Aceptar" does, and then the signed-in account
// is identified and the pages and store links are counted. A stored answer is
// applied without the banner; taking it back on /cookies stops PostHog and
// brings the banner back, also when that happened in another tab. The server
// HTML has no banner. It floats over the page only while it leaves room to read
// and to see the control with the focus (TG-394).
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act, useState } from 'react';
import { renderToString } from 'react-dom/server';
import { i18n } from '@tricigo/i18n';
import { getButton, press, queryAllButtons, renderScreen, screenText, flush } from '@tricigo/screen-test/dom';

const auth = vi.hoisted(() => ({ user: null as null | { id: string; email?: string }, isLoading: false }));
const analytics = vi.hoisted(() => ({
  start: vi.fn(async () => true),
  stop: vi.fn(),
  account: vi.fn(),
}));
const route = vi.hoisted(() => ({ pathname: '/' }));
const shared = vi.hoisted(() => ({
  trackEvent: vi.fn(),
}));

vi.mock('@/app/providers', () => ({ useAuth: () => auth }));
vi.mock('@/lib/webAnalytics', () => ({
  startWebAnalytics: analytics.start,
  stopWebAnalytics: analytics.stop,
  setAnalyticsAccount: analytics.account,
}));
vi.mock('@tricigo/utils/analytics', () => shared);
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname, useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { CookieConsent, storeLinkTarget } from '../../components/CookieConsent';
import { CookieChoiceButton } from '../../components/CookieChoiceButton';
import { SiteTop } from '../../components/SiteTop';
import { CONSENT_STORAGE_KEY, analyticsGrant, clearConsent, readConsent } from '../../lib/cookieConsent';

function stored(choice: string, v = 1) {
  localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ v, choice, at: '2026-12-05T00:00:00.000Z' }));
}

beforeEach(() => {
  localStorage.clear();
  auth.user = null;
  auth.isLoading = false;
  route.pathname = '/';
});

/** What another tab of the site did to the shared storage, and the event the browser sends here for it. */
async function inAnotherTab(change: () => void, key: string | null = CONSENT_STORAGE_KEY) {
  await act(async () => {
    change();
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
  await flush();
}

/** /cookies as the layout shows it: the button of the page and the banner. */
function Both() {
  return (
    <>
      <CookieConsent />
      <CookieChoiceButton />
    </>
  );
}

function choiceStatus(button: HTMLElement) {
  const description = document.getElementById(button.getAttribute('aria-describedby') ?? '');
  expect(description?.getAttribute('role')).toBe('status');
  return description;
}

/** The events sent, without the page views. */
const clicks = () => shared.trackEvent.mock.calls.filter(([name]) => name !== '$pageview');

describe('cookie banner', () => {
  it.each([
    ['es', 'Política de cookies'],
    ['en', 'Cookie policy'],
    ['pt', 'Política de cookies'],
  ])('names the policy link before a choice in %s', async (language, label) => {
    await i18n.changeLanguage(language);
    await renderScreen(CookieConsent);
    expect(document.querySelector('a[href="/cookies"]')?.textContent).toBe(label);
    expect(readConsent()).toBeNull();
    expect(analytics.start).not.toHaveBeenCalled();
  });

  it('keeps the fixed notice scrollable inside a short viewport before and after a failed save', async () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    try {
      await renderScreen(CookieConsent);
      const checkBounds = () => {
        // jsdom has no layout engine. Chromium measurements are in docs/qa/tg17/cookie-zoom.
        const notice = document.querySelector<HTMLElement>('section[role="region"]')!;
        expect(notice.style.maxHeight).toBe('calc(100dvh - 32px)');
        expect(notice.style.overflowY).toBe('auto');
        expect(notice.querySelector('a')?.getAttribute('href')).toBe('/cookies');
      };
      checkBounds();
      await press(getButton('Solo esenciales'));
      checkBounds();
      expect(readConsent()).toBeNull();
      expect(analytics.start).not.toHaveBeenCalled();
      await press(getButton('Entendido'));
      expect(document.querySelector('section[role="region"]')).toBeNull();
    } finally {
      blocked.mockRestore();
    }
  });

  it('asks without an answer, and starts nothing', async () => {
    await renderScreen(CookieConsent);
    expect(screenText()).toContain('Cookies en TriciGo');
    expect(screenText()).toContain('Usamos cookies esenciales para que el sitio funcione.');
    expect(document.querySelector('a[href="/cookies"]')).not.toBeNull();
    expect(analytics.start).not.toHaveBeenCalled();
  });

  it('"Solo esenciales" closes it, remembers it and never starts PostHog', async () => {
    await renderScreen(CookieConsent);
    await press(getButton('Solo esenciales'));
    expect(screenText()).not.toContain('Cookies en TriciGo');
    expect(readConsent()).toBe('essential');
    expect(analytics.start).not.toHaveBeenCalled();
  });

  it('"Aceptar" closes it, remembers it and starts PostHog once', async () => {
    await renderScreen(CookieConsent);
    await press(getButton('Aceptar'));
    expect(screenText()).not.toContain('Cookies en TriciGo');
    expect(readConsent()).toBe('all');
    expect(analytics.start).toHaveBeenCalledTimes(1);
  });

  it('applies a stored answer without asking', async () => {
    stored('all');
    await renderScreen(CookieConsent);
    expect(queryAllButtons('Aceptar')).toHaveLength(0);
    expect(analytics.start).toHaveBeenCalledTimes(1);

    await act(async () => { clearConsent(); });
    await flush();
    expect(screenText()).toContain('Cookies en TriciGo');
    expect(analytics.stop).toHaveBeenCalledTimes(1);
  });

  it('stops PostHog when the answer is taken back while it is still starting', async () => {
    analytics.start.mockImplementationOnce(() => new Promise<boolean>(() => {}));
    await renderScreen(CookieConsent);
    await press(getButton('Aceptar'));
    expect(analytics.start).toHaveBeenCalledTimes(1);
    analytics.stop.mockClear();
    await act(async () => { clearConsent(); });
    expect(analytics.stop).toHaveBeenCalledTimes(1);
  });

  it('a start that ends after the answer was taken back turns nothing on', async () => {
    let end!: (on: boolean) => void;
    analytics.start.mockImplementationOnce(() => new Promise<boolean>((resolve) => { end = resolve; }));
    await renderScreen(CookieConsent);
    await press(getButton('Aceptar'));
    await act(async () => { clearConsent(); });
    await act(async () => end(true));
    expect(shared.trackEvent).not.toHaveBeenCalled();
  });

  it('a stored "essential" keeps PostHog off without asking', async () => {
    stored('essential');
    await renderScreen(CookieConsent);
    expect(queryAllButtons('Aceptar')).toHaveLength(0);
    expect(analytics.start).not.toHaveBeenCalled();
  });

  it('asks again when the answer is from an older version or unreadable', async () => {
    stored('all', 0);
    await renderScreen(CookieConsent);
    expect(getButton('Aceptar')).toBeTruthy();
    expect(analytics.start).not.toHaveBeenCalled();
  });

  it('the server HTML has no banner', () => {
    expect(renderToString(<CookieConsent />)).toBe('');
  });
});

// jsdom has no layout: the window, the header and the notice have the heights each test gives
// them. The real pages are in scripts/qa/web-focus.spec.mjs.
describe('the banner never covers what the reader is on (TG-394)', () => {
  let heights: { header: number; notice: number; control: number };
  let resized: Set<() => void>;
  const { innerHeight } = window;
  const banner = () => document.querySelector<HTMLElement>('section[role="region"]')!;
  const floats = () => banner().style.position === 'fixed';
  const coveredBottom = () => document.documentElement.style.getPropertyValue('--covered-bottom');
  const relayout = () => act(async () => { resized.forEach((run) => run()); window.dispatchEvent(new Event('resize')); });

  /** The page as the layout has it: the header, the page and, at the end, the banner. */
  function Page() {
    return (
      <>
        <SiteTop><header><button type="button">Menú</button></header></SiteTop>
        <main><a href="/blog">Leer</a></main>
        <CookieConsent />
      </>
    );
  }

  /** The focus arriving with Tab: with a click it would not be :focus-visible. */
  const focus = (el: HTMLElement) => act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    el.focus();
    el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', bubbles: true }));
  });

  beforeEach(() => {
    heights = { header: 69, notice: 210, control: 25 };
    resized = new Set();
    window.innerHeight = 800;
    vi.stubGlobal('ResizeObserver', class {
      private readonly run: () => void;
      constructor(run: () => void) { this.run = run; }
      observe() { resized.add(this.run); }
      disconnect() { resized.delete(this.run); }
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const height = this.matches('.site-top') ? heights.header : this.matches('section[role="region"]') ? heights.notice : heights.control;
      return { top: 300, bottom: 300 + height, height } as DOMRect;
    });
    HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    window.innerHeight = innerHeight;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  });

  it('floats while there is room, and says how much of the page it covers until it is answered', async () => {
    await renderScreen(Page);
    expect(floats()).toBe(true);
    expect(coveredBottom()).toBe('226px');
    await press(getButton('Solo esenciales'));
    expect(coveredBottom()).toBe('');
  });

  it('with enlarged text it is the last thing in the page, whole and covering nothing', async () => {
    heights = { header: 135, notice: 499, control: 38 }; // measured at 360x800 with 24px text
    await renderScreen(Page);
    expect(floats()).toBe(false);
    expect(banner().style.maxHeight).toBe('');
    expect(coveredBottom()).toBe('');
    expect(document.querySelector('main')!.compareDocumentPosition(banner()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(getButton('Aceptar')).toBeTruthy();
  });

  it('floats again when there is room for it: a turned phone, a closed menu', async () => {
    await renderScreen(Page);
    window.innerHeight = 360;
    await relayout();
    expect(floats()).toBe(false);
    window.innerHeight = 800;
    await relayout();
    expect(floats()).toBe(true);
    heights.header = 618; // the open phone menu
    await relayout();
    expect(floats()).toBe(false);
    heights.header = 69;
    await relayout();
    expect(floats()).toBe(true);
  });

  it('steps aside for a control that does not fit above it, and stays there until it is answered', async () => {
    await renderScreen(Page);
    heights.control = 480; // 800 - 69 - 226 leaves 505, and the outline and its air take 16 more
    await focus(document.querySelector('main a')!);
    expect(floats()).toBe(true);
    await focus(getButton('Menú'));
    heights.control = 500;
    await focus(document.querySelector('main a')!);
    expect(floats()).toBe(false);
    await relayout();
    expect(floats()).toBe(false);

    await press(getButton('Solo esenciales'));
    heights.control = 25;
    await act(async () => { clearConsent(); });
    expect(floats()).toBe(true);
  });

  it('stays where it is while the focus is in the header or in the banner itself', async () => {
    heights.control = 600;
    await renderScreen(Page);
    await focus(getButton('Menú'));
    await focus(getButton('Aceptar'));
    expect(floats()).toBe(true);
  });

  it('its buttons are big enough for a finger', async () => {
    await renderScreen(Page);
    for (const label of ['Solo esenciales', 'Aceptar']) expect(getButton(label).style.minHeight).toBe('44px');
  });
});

describe('after "Aceptar"', () => {
  it('gives the signed-in account before it starts, without the synthetic phone email', async () => {
    auth.user = { id: 'user-1', email: 'phone_5355550199@tricigo.app' };
    stored('all');
    await renderScreen(CookieConsent);
    expect(analytics.account.mock.calls).toEqual([[{ id: 'user-1', email: undefined }]]);
    expect(analytics.account.mock.invocationCallOrder[0]).toBeLessThan(analytics.start.mock.invocationCallOrder[0]!);
  });

  it('without a session it says there is none', async () => {
    stored('all');
    await renderScreen(CookieConsent);
    expect(analytics.account.mock.calls).toEqual([[null]]);
  });

  it('starts nothing and counts nothing until the page knows who is signed in', async () => {
    auth.isLoading = true;
    stored('all');
    await renderScreen(CookieConsent);
    expect(analytics.account).not.toHaveBeenCalled();
    expect(analytics.start).not.toHaveBeenCalled();
    expect(shared.trackEvent).not.toHaveBeenCalled();
  });

  it('counts the clicks on the store links, and nothing else', async () => {
    stored('all');
    await renderScreen(CookieConsent);
    const links = document.createElement('div');
    links.innerHTML = `
      <a id="play" href="https://play.google.com/store/apps/details?id=app.tricigo.client"><span id="inner">Google Play</span></a>
      <a id="ios-driver" href="https://apps.apple.com/app/id6785157051">App Store</a>
      <a id="blog" href="/blog">Blog</a>`;
    document.body.appendChild(links);
    const noNav = (e: Event) => e.preventDefault();
    document.addEventListener('click', noNav);
    try {
      (document.getElementById('inner') as HTMLElement).click();
      (document.getElementById('ios-driver') as HTMLElement).click();
      (document.getElementById('blog') as HTMLElement).click();
    } finally {
      document.removeEventListener('click', noNav);
    }
    expect(clicks()).toEqual([
      ['store_link_clicked', { store: 'google_play', app: 'client', path: '/' }],
      ['store_link_clicked', { store: 'app_store', app: 'driver', path: '/' }],
    ]);
  });

  it('counts the page the visitor is on and each one they go to, once', async () => {
    stored('all');
    let render!: () => void;
    function Site() {
      const [, setTurn] = useState(0);
      render = () => setTurn((n) => n + 1);
      return <CookieConsent />;
    }
    await renderScreen(Site);
    expect(shared.trackEvent.mock.calls).toEqual([['$pageview']]);
    await act(async () => render());
    expect(shared.trackEvent).toHaveBeenCalledTimes(1);
    route.pathname = '/blog';
    await act(async () => render());
    expect(shared.trackEvent.mock.calls).toEqual([['$pageview'], ['$pageview']]);
  });

  it('counts no page without consent', async () => {
    await renderScreen(CookieConsent);
    await press(getButton('Solo esenciales'));
    expect(shared.trackEvent).not.toHaveBeenCalled();
  });

  it('does not count store clicks without consent', async () => {
    await renderScreen(CookieConsent);
    const a = document.createElement('a');
    a.href = 'https://apps.apple.com/app/id6785157005';
    a.addEventListener('click', (e) => e.preventDefault());
    document.body.appendChild(a);
    a.click();
    expect(shared.trackEvent).not.toHaveBeenCalled();
  });
});

describe('storeLinkTarget', () => {
  it('knows the four store links and nothing else', () => {
    expect(storeLinkTarget('https://play.google.com/store/apps/details?id=app.tricigo.driver')).toEqual({ store: 'google_play', app: 'driver' });
    expect(storeLinkTarget('https://apps.apple.com/app/id6785157005')).toEqual({ store: 'app_store', app: 'client' });
    expect(storeLinkTarget('https://play.google.com/store/apps/details?id=com.other')).toBeNull();
    expect(storeLinkTarget('https://apps.apple.com/app/id67851570059')).toBeNull();
    expect(storeLinkTarget('https://evil.example/apps.apple.com/app/id6785157005')).toBeNull();
    expect(storeLinkTarget('/conductores')).toBeNull();
  });
});

describe('the same choice in every tab', () => {
  it('withdrawn in another tab: PostHog stops here, the banner asks and the button says so', async () => {
    stored('all');
    await renderScreen(Both);
    expect(screenText()).toContain('Aceptaste las cookies de analítica.');
    await inAnotherTab(() => localStorage.removeItem(CONSENT_STORAGE_KEY));
    expect(analytics.stop).toHaveBeenCalledTimes(1);
    expect(getButton('Aceptar')).toBeTruthy();
    expect(screenText()).toContain('Todavía no elegiste');
  });

  it('the whole storage cleared in another tab (the event has no key) counts as withdrawn', async () => {
    stored('all');
    await renderScreen(Both);
    await inAnotherTab(() => localStorage.clear(), null);
    expect(analytics.stop).toHaveBeenCalledTimes(1);
    expect(screenText()).toContain('Todavía no elegiste');
  });

  it('"Solo esenciales" in another tab stops PostHog here without asking again', async () => {
    stored('all');
    await renderScreen(Both);
    await inAnotherTab(() => stored('essential'));
    expect(analytics.stop).toHaveBeenCalledTimes(1);
    expect(queryAllButtons('Aceptar')).toHaveLength(0);
    expect(screenText()).toContain('Elegiste solo las cookies esenciales.');
  });

  it('accepted in another tab: the banner closes here and PostHog starts', async () => {
    await renderScreen(Both);
    expect(getButton('Aceptar')).toBeTruthy();
    await inAnotherTab(() => stored('all'));
    expect(queryAllButtons('Aceptar')).toHaveLength(0);
    expect(analytics.start).toHaveBeenCalledTimes(1);
    expect(screenText()).toContain('Aceptaste las cookies de analítica.');
  });

  it.each([
    ['comes back to the front', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['comes back with the back button', () => window.dispatchEvent(new Event('pageshow'))],
  ])('a tab that missed the event notices when it %s', async (_how, wake) => {
    stored('all');
    await renderScreen(Both);
    localStorage.removeItem(CONSENT_STORAGE_KEY);
    expect(analytics.stop).not.toHaveBeenCalled();
    await act(async () => { wake(); });
    await flush();
    expect(analytics.stop).toHaveBeenCalledTimes(1);
    expect(screenText()).toContain('Todavía no elegiste');
  });

  it('another key changing, or coming back with the same answer, changes nothing', async () => {
    stored('all');
    await renderScreen(Both);
    await inAnotherTab(() => localStorage.setItem('tricigo_language', 'en'), 'tricigo_language');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(analytics.start).toHaveBeenCalledTimes(1);
    expect(analytics.stop).not.toHaveBeenCalled();
  });
});

describe('when the browser does not let us store the answer', () => {
  function breakStorage(...methods: ('getItem' | 'setItem' | 'removeItem')[]) {
    const spies = methods.map((m) =>
      vi.spyOn(Storage.prototype, m).mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); }),
    );
    return () => spies.forEach((spy) => spy.mockRestore());
  }

  it.each(['Aceptar', 'Solo esenciales'])('"%s": the banner says so, PostHog stays off and it can be closed', async (button) => {
    const fix = breakStorage('getItem', 'setItem', 'removeItem');
    try {
      await renderScreen(CookieConsent);
      await press(getButton(button));
      expect(screenText()).toContain('Tu navegador no nos dejó guardar tu elección. Mientras tanto, solo usamos las cookies esenciales.');
      expect(analytics.start).not.toHaveBeenCalled();
      await press(getButton('Entendido'));
      expect(screenText()).toBe('');
      expect(analyticsGrant()).toBeNull();
    } finally {
      fix();
    }
  });

  it('a full storage that works again later does not bring an unsaved "Aceptar" back', async () => {
    const fix = breakStorage('setItem');
    await renderScreen(CookieConsent);
    await press(getButton('Aceptar'));
    fix();
    await inAnotherTab(() => stored('essential'));
    await inAnotherTab(() => localStorage.removeItem(CONSENT_STORAGE_KEY));
    expect(analytics.start).not.toHaveBeenCalled();
    expect(getButton('Aceptar')).toBeTruthy();
  });

  it('a withdrawal that cannot be stored stops PostHog, and /cookies says it was not saved', async () => {
    stored('all');
    await renderScreen(Both);
    expect(analytics.stop).not.toHaveBeenCalled();
    const change = getButton('Cambiar mi elección');
    change.focus();
    const status = choiceStatus(change);
    expect(status?.textContent).toBe('Aceptaste las cookies de analítica.');
    const fix = breakStorage('setItem', 'removeItem');
    try {
      await press(change);
      expect(analytics.stop).toHaveBeenCalledTimes(1);
      expect(analytics.start).toHaveBeenCalledTimes(1);
      expect(screenText()).toContain('Tu navegador no nos dejó guardar tu elección.');
      expect(status?.textContent).toContain('Tu navegador no nos dejó guardar tu elección.');
      expect(document.activeElement).toBe(change);
      expect(analyticsGrant()).toBeNull();
    } finally {
      fix();
    }
    await press(change);
    expect(choiceStatus(change)).toBe(status);
    expect(status?.textContent).toContain('Todavía no elegiste');
    expect(document.activeElement).toBe(change);
    expect(readConsent()).toBeNull();
  });

  it.each([
    ['en', 'Accept', 'Your browser did not let us save your choice.', 'Got it'],
    ['pt', 'Aceitar', 'Seu navegador não nos deixou salvar sua escolha.', 'Entendi'],
  ])('says it in %s too', async (language, accept, notSaved, close) => {
    await i18n.changeLanguage(language);
    const fix = breakStorage('setItem');
    try {
      await renderScreen(CookieConsent);
      await press(getButton(accept));
      expect(screenText()).toContain(notSaved);
      expect(getButton(close)).toBeTruthy();
    } finally {
      fix();
    }
  });
});

describe('the /cookies button', () => {
  it.each([
    ['en', 'You accepted the analytics cookies.', 'Change my choice', 'You have not chosen yet: we only use the essential ones.', 'Essential only', 'You chose essential cookies only.'],
    ['pt', 'Você aceitou os cookies de análise.', 'Mudar minha escolha', 'Você ainda não escolheu: usamos somente os essenciais.', 'Somente essenciais', 'Você escolheu somente os cookies essenciais.'],
  ])('speaks the language of the site: %s', async (language, accepted, change, none, essentialOnly, essential) => {
    // The setup goes back to Spanish before each test.
    await i18n.changeLanguage(language);
    stored('all');
    await renderScreen(Both);
    const button = getButton(change);
    const status = choiceStatus(button);
    expect(screenText()).toContain(accepted);
    expect(status?.textContent).toBe(accepted);
    await press(button);
    expect(screenText()).toContain(none);
    expect(status?.textContent).toBe(none);
    await press(getButton(essentialOnly));
    expect(screenText()).toContain(essential);
    expect(status?.textContent).toBe(essential);
  });

  it('links to the choice only after mounting and updates it when another tab changes it', async () => {
    stored('all');
    expect(renderToString(<CookieChoiceButton />)).not.toContain('aria-describedby');
    await renderScreen(CookieChoiceButton);
    const button = getButton('Cambiar mi elección');
    const status = choiceStatus(button);
    expect(status?.textContent).toBe('Aceptaste las cookies de analítica.');
    await inAnotherTab(() => stored('essential'));
    expect(status?.textContent).toBe('Elegiste solo las cookies esenciales.');
  });

  it('shows the current choice and takes it back', async () => {
    stored('all');
    await renderScreen(CookieChoiceButton);
    expect(screenText()).toContain('Aceptaste las cookies de analítica.');
    await press(getButton('Cambiar mi elección'));
    expect(readConsent()).toBeNull();
    expect(screenText()).toContain('Todavía no elegiste');
  });
});
