import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, press, queryAllButtons, queryAllByText, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { Platform } from 'react-native';
import { tr } from '@tricigo/screen-test/i18n';
import BlogScreen from '../../../app/profile/blog';

// Native pull gestures are unavailable in jsdom. Keep the real Screen and invoke its callback.
const pull = vi.hoisted(() => ({ refresh: undefined as (() => void) | undefined }));
vi.mock('@tricigo/ui/Screen', async original => {
  const ui = await original<typeof import('@tricigo/ui/Screen')>();
  return {
    ...ui,
    Screen: (props: React.ComponentProps<typeof ui.Screen>) => {
      pull.refresh = props.refreshControl?.props.onRefresh;
      return <ui.Screen {...props} />;
    },
  };
});

const post = (n: number) => ({
  id: 'post-' + n, title_es: 'Artículo ' + n, excerpt_es: 'Resumen ' + n, body_es: 'Contenido ' + n,
  is_published: true, published_at: '2026-12-11T14:00:00Z',
});
const failure = () => json({ message: 'Unavailable' }, { status: 503 });
const retry = tr('retry');
const loadError = tr('load_error');
const empty = tr('profile.no_posts');
let responses: Array<Response | Promise<Response>>;
let reads: URLSearchParams[];

beforeEach(() => {
  pull.refresh = undefined;
  responses = [];
  reads = [];
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/blog_posts', req => {
    expect(req.method).toBe('GET');
    reads.push(new URLSearchParams(req.path.split('?')[1]));
    return responses.shift() ?? failure();
  });
});

function expectReads(n: number) {
  expect(reads).toHaveLength(n);
  for (const q of reads) {
    expect(q.get('is_published')).toBe('eq.true');
    expect(q.get('order')).toBe('published_at.desc');
    expect(q.get('offset')).toBe('0');
    expect(q.get('limit')).toBe('20');
  }
}

async function refresh() {
  const handler = pull.refresh;
  if (!handler) throw new Error('No pull-to-refresh callback');
  await act(async () => { handler(); });
  await flush();
}

it('exposes the refreshed article as a single keyboard-focusable web button', async () => {
  const os = Platform.OS;
  Object.assign(Platform, { OS: 'web' });
  try {
    responses.push(json([post(1), post(2)]), json([post(2), post(3)]));
    await renderScreen(BlogScreen);
    await flush();
    expect(getByText(post(2).title_es)).toBeTruthy();
    await refresh();
    const row = getByText(post(3).title_es).closest<HTMLElement>('button, [tabindex="0"]');
    if (!row) throw new Error('Missing focusable article');
    row.focus();
    expect(document.activeElement).toBe(row);
    // Browsers dispatch the keyboard click on native buttons. jsdom does not.
    expect(row).toBeInstanceOf(HTMLButtonElement);
    expect(row.matches('button[type="button"]:enabled')).toBe(true);
    expect(row.getAttribute('aria-label') ?? row.textContent).toContain(post(3).title_es);
    expect(row.querySelector('button, [role="button"], [tabindex="0"]')).toBeNull();
    await press(row);
    expect(queryAllByText(post(3).body_es)).toHaveLength(1);
    expect(queryAllByText(post(2).body_es)).toHaveLength(0);
    expect(reads).toHaveLength(2);
  } finally {
    Object.assign(Platform, { OS: os });
  }
});

it('shows an empty blog only after a successful empty read', async () => {
  responses.push(json([]));
  await renderScreen(BlogScreen);
  expect(getByText(empty)).toBeTruthy();
  expect(queryAllButtons(retry)).toHaveLength(0);
  expectReads(1);
});

it('distinguishes a failed first read from an empty blog and retries until it succeeds', async () => {
  responses.push(failure(), failure(), json([post(1)]));
  await renderScreen(BlogScreen);
  expect(queryAllByText(empty)).toHaveLength(0);
  expect(getByText(loadError)).toBeTruthy();
  await press(getButton(retry));
  expect(getByText(loadError)).toBeTruthy();
  await press(getButton(retry));
  expect(getByText(post(1).title_es)).toBeTruthy();
  expect(queryAllButtons(retry)).toHaveLength(0);
  expectReads(3);
});

it('retains the current posts on refresh failure until retry confirms an empty list', async () => {
  responses.push(json([post(1)]), failure(), json([]));
  await renderScreen(BlogScreen);
  await refresh();
  expect(getByText(post(1).title_es)).toBeTruthy();
  expect(getByText(loadError)).toBeTruthy();
  await press(getButton(retry));
  expect(getByText(empty)).toBeTruthy();
  expect(queryAllByText(post(1).title_es)).toHaveLength(0);
  expectReads(3);
});

it('refreshes published posts on return without showing a removed post', async () => {
  responses.push(json([post(1)]), json([post(2)]));
  await renderScreen(BlogScreen);
  expect(getByText(post(1).title_es)).toBeTruthy();
  await act(async () => { refocusScreens(); });
  await flush();
  expect(getByText(post(2).title_es)).toBeTruthy();
  expect(queryAllByText(post(1).title_es)).toHaveLength(0);
  expectReads(2);
});

it.each(['success', 'failure'])('ignores an older %s after a successful pull', async outcome => {
  let finish!: (response: Response) => void;
  responses.push(new Promise(resolve => { finish = resolve; }), json([post(2)]));
  await renderScreen(BlogScreen);
  await refresh();
  expect(getByText(post(2).title_es)).toBeTruthy();
  await act(async () => { finish(outcome === 'success' ? json([post(1)]) : failure()); });
  await flush();
  expect(getByText(post(2).title_es)).toBeTruthy();
  expect(queryAllByText(post(1).title_es)).toHaveLength(0);
  expect(queryAllButtons(retry)).toHaveLength(0);
  expectReads(2);
});

it('preserves the latest failure when an old successful load arrives after it', async () => {
  let finish!: (response: Response) => void;
  responses.push(new Promise(resolve => { finish = resolve; }), failure(), json([post(3)]));
  await renderScreen(BlogScreen);
  await refresh();
  await act(async () => { finish(json([post(1)])); });
  await flush();
  expect(queryAllByText(post(1).title_es)).toHaveLength(0);
  expect(getByText(loadError)).toBeTruthy();
  await press(getButton(retry));
  expect(getByText(post(3).title_es)).toBeTruthy();
  expectReads(3);
});

async function returnToBlog() {
  await act(async () => { refocusScreens(); });
  await flush();
}

it('updates the open article by ID after a failed refresh and a reorder', async () => {
  const edited = { ...post(1), title_es: 'Nuevo título', body_es: 'Contenido corregido' };
  responses.push(json([post(1), post(2)]), failure(), json([post(2), edited]));
  await renderScreen(BlogScreen);
  await press(getByText(post(1).title_es));
  expect(getByText(post(1).body_es)).toBeTruthy();
  await returnToBlog();
  expect(getByText(post(1).body_es)).toBeTruthy();
  await returnToBlog();
  expect(queryAllByText(edited.title_es)).toHaveLength(2);
  expect(getByText(edited.body_es)).toBeTruthy();
  expect(queryAllByText(post(1).body_es)).toHaveLength(0);
  expect(reads).toHaveLength(3);
});

it('closes the reader when the post leaves the loaded set and keeps it closed on its return', async () => {
  responses.push(json([post(1)]), json([post(2)]), json([post(1)]));
  await renderScreen(BlogScreen);
  await press(getByText(post(1).title_es));
  expect(getByText(post(1).body_es)).toBeTruthy();
  await returnToBlog();
  expect(getByText(post(2).title_es)).toBeTruthy();
  expect(queryAllByText(post(1).body_es)).toHaveLength(0);
  await returnToBlog();
  expect(getByText(post(1).title_es)).toBeTruthy();
  expect(queryAllByText(post(1).body_es)).toHaveLength(0);
});

it('keeps a dismissal made while refreshing the open article', async () => {
  let finish!: (response: Response) => void;
  responses.push(json([post(1)]), new Promise(resolve => { finish = resolve; }));
  await renderScreen(BlogScreen);
  await press(getByText(post(1).title_es));
  expect(getByText(post(1).body_es)).toBeTruthy();
  await returnToBlog();
  await press(getButton(tr('close')));
  await act(async () => finish(json([post(1), post(2)])));
  await flush();
  expect(getByText(post(2).title_es)).toBeTruthy();
  expect(queryAllByText(post(1).body_es)).toHaveLength(0);
});

it('ignores a superseded refresh that would close the current reader', async () => {
  let finish!: (response: Response) => void;
  const edited = { ...post(1), body_es: 'Edición más reciente' };
  responses.push(json([post(1)]), new Promise(resolve => { finish = resolve; }), json([edited]));
  await renderScreen(BlogScreen);
  await press(getByText(post(1).title_es));
  await returnToBlog();
  await returnToBlog();
  expect(getByText(edited.body_es)).toBeTruthy();
  await act(async () => finish(json([])));
  await flush();
  expect(getByText(edited.body_es)).toBeTruthy();
  expectReads(3);
});
