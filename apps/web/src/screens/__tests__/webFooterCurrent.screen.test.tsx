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
      listeners.forEach(listener => listener());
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
const recharge = vi.hoisted(() => vi.fn(() => false));
vi.mock('@tricigo/api', () => ({ useFeatureFlag: recharge }));

const current = () => Array.from(document.querySelectorAll('footer [aria-current="page"]'),
  link => link.getAttribute('href'));

beforeEach(() => {
  route.set('/blog');
  recharge.mockReturnValue(false);
});

it('marks only the exact public page and preserves focused links as the pathname changes', async () => {
  await renderScreen(WebFooter);
  const blog = document.querySelector<HTMLAnchorElement>('footer a[href="/blog"]')!;
  blog.focus();
  expect(current()).toEqual(['/blog']);
  expect(blog.style.textDecoration).toContain('underline');
  for (const path of ['/contact', '/auto', '/moto', '/conductores', '/empresas', '/triciclo',
    '/mensajeria', '/privacy', '/terms', '/delivery-policy', '/aml', '/cookies', '/blog']) {
    await act(async () => route.set(path + '/'));
    expect(current()).toEqual([path]);
    expect(document.activeElement).toBe(blog);
  }
  for (const path of ['/blog/article', '/motoneta', '/empresas/registro', '/', null]) {
    await act(async () => route.set(path));
    expect(current()).toEqual([]);
    expect(blog.style.textDecoration).toBe('');
  }
});

it.each([false, true])('keeps the original anchors outside public navigation, recharge flag %s', async enabled => {
  recharge.mockReturnValue(enabled);
  await renderScreen(WebFooter);
  expect(recharge).toHaveBeenCalledWith('diaspora_recharge_enabled');
  expect(!!document.querySelector('footer a[href="/recargar"]')).toBe(enabled);
  for (const path of ['/recargar', '/refunds', '/account/delete', '/wallet/gift/scan']) {
    await act(async () => route.set(path));
    expect(current()).toEqual([]);
  }
});

it('keeps server HTML neutral and marks the browser pathname after hydration', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  host.innerHTML = renderToString(<WebFooter />);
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
