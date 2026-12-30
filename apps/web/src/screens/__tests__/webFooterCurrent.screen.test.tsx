// The footer marks the page the reader is on (TG-14; from Codex's draft #1831).
import { act } from 'react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { WebFooter } from '@/app/web-footer';

const route = vi.hoisted(() => {
  let path: string | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => path,
    set(next: string | null) {
      path = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  return { usePathname: () => useSyncExternalStore(route.subscribe, route.get, route.get) };
});
const recharge = vi.hoisted(() => vi.fn(() => true));
vi.mock('@tricigo/api', () => ({ useFeatureFlag: recharge }));

const current = () => Array.from(document.querySelectorAll('footer [aria-current="page"]'), (link) => link.getAttribute('href'));

beforeEach(() => {
  route.set('/blog');
  recharge.mockReturnValue(true);
});

it('marks every page of its columns, one at a time, and keeps the focus where it is', async () => {
  await renderScreen(WebFooter);
  const pages = Array.from(document.querySelectorAll('.footer-grid a[href^="/"]'), (link) => link.getAttribute('href')!);
  expect(pages).toHaveLength(17);
  expect(pages).toContain('/transporte');
  const blog = document.querySelector<HTMLAnchorElement>('footer a[href="/blog"]')!;
  blog.focus();
  expect(current()).toEqual(['/blog']);
  for (const path of pages) {
    await act(async () => route.set(path));
    expect(current()).toEqual([path]);
    expect(document.activeElement).toBe(blog);
  }
});

it('marks nothing on a page inside another one, or on one it does not link', async () => {
  await renderScreen(WebFooter);
  for (const path of ['/blog/article', '/motoneta', '/empresas/registro', '/', null]) {
    await act(async () => route.set(path));
    expect(current()).toEqual([]);
  }
});

it('hides Recargar with its flag off', async () => {
  recharge.mockReturnValue(false);
  await renderScreen(WebFooter);
  expect(recharge).toHaveBeenCalledWith('diaspora_recharge_enabled');
  expect(document.querySelector('footer a[href="/recargar"]')).toBeNull();
});

it('the server HTML marks nothing, and hydrates without a mismatch', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  host.innerHTML = renderToString(<WebFooter />);
  expect(host.querySelector('footer a[href="/transporte"]')).not.toBeNull();
  expect(current()).toEqual([]);
  route.set('/terms');
  const onRecoverableError = vi.fn();
  let root!: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(host, <WebFooter />, { onRecoverableError }); });
  try {
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(current()).toEqual(['/terms']);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
