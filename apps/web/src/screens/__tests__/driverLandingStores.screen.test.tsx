// ============================================================
// /conductores, the driver landing (TG-134, F13).
//
// The closing call to action, "Empezar ahora", was one link to Google Play,
// so a person on an iPhone was sent to a store their phone cannot use. It now
// offers both stores, each named for the driver app, with the same links as
// the buttons at the top of the page.
// ============================================================

import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => '/conductores',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import ConductoresPage from '@/app/conductores/page';

const PLAY_DRIVER = 'https://play.google.com/store/apps/details?id=app.tricigo.driver';
const APPSTORE_DRIVER = 'https://apps.apple.com/app/id6785157051';

function storeLinks(root: ParentNode): HTMLAnchorElement[] {
  return Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]')).filter((a) =>
    /play\.google\.com|apps\.apple\.com/.test(a.href),
  );
}

describe('web /conductores', () => {
  it('keeps focus clearance on the opening store links and FAQ summaries', () => {
    // jsdom drops the mixed-unit min() in its CSS parser. Check the emitted style.
    const root = document.createElement('div');
    root.innerHTML = renderToStaticMarkup(<ConductoresPage />);
    const stores = storeLinks(root);
    const questions = root.querySelectorAll('main summary');
    expect(stores.map(link => link.href)).toEqual([PLAY_DRIVER, APPSTORE_DRIVER, PLAY_DRIVER, APPSTORE_DRIVER]);
    expect(questions).toHaveLength(5);
    for (const target of [...stores.slice(0, 2), ...Array.from(questions)]) {
      expect(target.getAttribute('style')).toContain('scroll-margin-block:min(6rem, 35vh) 6px');
    }
    for (const link of stores.slice(2)) expect(link.getAttribute('style')).not.toContain('scroll-margin-block');
  });

  it('ends with both stores of the driver app, not only Google Play', async () => {
    await renderScreen(ConductoresPage);
    const closing = getByText('Tu vehículo puede trabajar para ti').parentElement!;
    const links = storeLinks(closing);

    expect(links.map((a) => a.href).sort()).toEqual([APPSTORE_DRIVER, PLAY_DRIVER]);
    const play = links.find((a) => a.href === PLAY_DRIVER)!;
    const apple = links.find((a) => a.href === APPSTORE_DRIVER)!;
    expect(play.textContent).toBe(tr('driver_landing.store_play', { ns: 'web' }));
    expect(apple.textContent).toBe(tr('driver_landing.store_apple', { ns: 'web' }));
    expect(play.textContent).toContain('TriciGo Conductor');
    expect(apple.textContent).toContain('TriciGo Conductor');
  });

  it('contrasts focus with the orange closing panel and leaves the opening links alone', async () => {
    await renderScreen(ConductoresPage);
    const closing = getByText('Tu vehículo puede trabajar para ti').parentElement!;
    const links = storeLinks(closing);
    expect(links).toHaveLength(2);
    for (const link of links) {
      link.focus();
      expect(document.activeElement).toBe(link);
      expect(link.style.outlineColor).toBe('var(--on-primary)');
    }

    const opening = storeLinks(document.body).filter((link) => !closing.contains(link));
    expect(opening).toHaveLength(2);
    for (const link of opening) expect(link.style.outlineColor).toBe('');
  });

  // jsdom checks the padding rule. Browser word bounds are in docs/qa/tg17/driver-store.
  it('limits horizontal padding on both closing links as the text grows', async () => {
    await renderScreen(ConductoresPage);
    const links = storeLinks(getByText('Tu vehículo puede trabajar para ti').parentElement!);
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link.style.paddingInline).toBe('min(5vw, 1.5rem)');
    }
  });

  it('links only to the driver app in either store, on the whole page', async () => {
    await renderScreen(ConductoresPage);
    const links = storeLinks(document.body);

    expect(links.length).toBeGreaterThanOrEqual(4);
    for (const a of links) expect([PLAY_DRIVER, APPSTORE_DRIVER]).toContain(a.href);
    expect(links.filter((a) => a.href === APPSTORE_DRIVER).length).toBe(links.filter((a) => a.href === PLAY_DRIVER).length);
  });
});
