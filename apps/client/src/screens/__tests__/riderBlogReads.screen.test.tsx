import { act } from 'react';
import { Platform, type FlatListProps } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, getByText, press, queryAllButtons, queryAllByText, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import BlogScreen from '../../../app/profile/blog';

const list = vi.hoisted(() => ({ props: null as FlatListProps<unknown> | null, scrolls: [] as string[] }));
// jsdom has no native scroll gestures. Drive the list callbacks and keep the real rows.
vi.mock('react-native', async original => {
  const native = await original<typeof import('react-native')>();
  return {
    ...native,
    FlatList: (props: FlatListProps<unknown>) => {
      list.props = props;
      return <native.FlatList {...props} onEndReached={undefined} initialNumToRender={30} />;
    },
    // react-native-web drops className: keep what the article asks for.
    ScrollView: (props: { children?: import('react').ReactNode; className?: string }) => {
      list.scrolls.push(props.className ?? '');
      return <native.ScrollView {...props} />;
    },
  };
});

function post(n: number) {
  return {
    id: `post-${n}`, title_es: `Artículo ${n}`, excerpt_es: `Resumen ${n}`, body_es: `Contenido ${n}`,
    is_published: true, published_at: new Date(Date.UTC(2026, 11, 10, 12, -n)).toISOString(),
  };
}
const firstPage = Array.from({ length: 10 }, (_, i) => post(i + 1));
const failure = () => json({ message: 'Unavailable' }, { status: 503 });
const emptyTitle = tr('profile.no_blog_posts');
const loadError = tr('load_error');
const retry = tr('retry');
let replies: Array<Response | Promise<Response>>;
let reads: URLSearchParams[];

beforeEach(() => {
  list.props = null;
  list.scrolls = [];
  replies = [];
  reads = [];
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/blog_posts', req => {
    if (req.method !== 'GET') throw new Error('Expected a read-only request');
    reads.push(new URLSearchParams(req.path.split('?')[1]));
    return replies.shift() ?? failure();
  });
});

function expectPages(...offsets: number[]) {
  expect(reads.map(query => Number(query.get('offset')))).toEqual(offsets);
  for (const query of reads) {
    expect(query.get('is_published')).toBe('eq.true');
    expect(query.get('order')).toBe('published_at.desc');
    expect(query.get('limit')).toBe('10');
  }
}

async function openBlog() {
  await renderScreen(BlogScreen);
  await flush();
}

async function nextPage() {
  const end = list.props?.onEndReached;
  if (!end) throw new Error('Missing end-of-list handler');
  await act(async () => { end({ distanceFromEnd: 0 }); });
  await flush();
}

async function refresh() {
  const pull = list.props?.refreshControl?.props.onRefresh;
  if (!pull) throw new Error('Missing pull-to-refresh handler');
  await act(async () => { pull(); });
  await flush();
}

it('exposes the refreshed article as a single keyboard-focusable web button', async () => {
  const os = Platform.OS;
  Object.assign(Platform, { OS: 'web' });
  try {
    replies.push(json([post(1), post(2)]), json([post(2), post(3)]));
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

it('shows an empty state only after a successful empty first page', async () => {
  replies.push(json([]));
  await openBlog();
  expect(getByText(emptyTitle)).toBeTruthy();
  expect(queryAllButtons(retry)).toHaveLength(0);
  await nextPage();
  expectPages(0);
});

it('retries the first page after repeated failures without skipping to page two', async () => {
  replies.push(failure(), failure(), json([post(1)]));
  await openBlog();
  expect(getByText(loadError)).toBeTruthy();
  expect(queryAllByText(emptyTitle)).toHaveLength(0);
  await nextPage();
  expectPages(0);

  await press(getButton(retry));
  expect(getByText(loadError)).toBeTruthy();
  await press(getButton(retry));
  expect(getByText(post(1).title_es)).toBeTruthy();
  expect(queryAllByText(loadError)).toHaveLength(0);
  expectPages(0, 0, 0);
});

it('can confirm the blog really is empty on retry', async () => {
  replies.push(failure(), json([]));
  await openBlog();
  await press(getButton(retry));
  expect(getByText(emptyTitle)).toBeTruthy();
  expect(queryAllButtons(retry)).toHaveLength(0);
  expectPages(0, 0);
});

it('keeps articles after a failed append and retries only the missing page', async () => {
  replies.push(json(firstPage), failure(), json([post(11)]));
  await openBlog();
  await nextPage();
  expect(getByText(post(1).title_es)).toBeTruthy();
  expect(getByText(loadError)).toBeTruthy();
  await nextPage();
  expectPages(0, 10);
  await press(getButton(retry));
  expect(queryAllByText(post(1).title_es)).toHaveLength(1);
  expect(getByText(post(11).title_es)).toBeTruthy();
  expect(queryAllButtons(retry)).toHaveLength(0);
  await nextPage();
  expectPages(0, 10, 10);
});

it('retains previous articles on refresh failure and replaces them on retry', async () => {
  replies.push(json([post(1)]), failure(), json([post(2)]));
  await openBlog();
  await refresh();
  expect(getByText(post(1).title_es)).toBeTruthy();
  await press(getButton(retry));
  expect(getByText(post(2).title_es)).toBeTruthy();
  expect(queryAllByText(post(1).title_es)).toHaveLength(0);
  expectPages(0, 0, 0);
});

it.each(['success', 'failure'])('ignores a superseded page ending in %s after a refresh', async result => {
  let release!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  replies.push(json(firstPage), pending, json([post(20)]));
  await openBlog();
  await nextPage();
  await refresh();
  expect(getByText(post(20).title_es)).toBeTruthy();
  await act(async () => release(result === 'success' ? json([post(11)]) : failure()));
  await flush();
  expect(queryAllByText(post(11).title_es)).toHaveLength(0);
  expect(queryAllButtons(retry)).toHaveLength(0);
  expect(getByText(post(20).title_es)).toBeTruthy();
  expectPages(0, 10, 0);
});

it('requests the next page once even when the list reaches its end twice', async () => {
  let release!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  replies.push(json(firstPage), pending);
  await openBlog();
  await nextPage();
  await nextPage();
  await act(async () => release(json([post(11)])));
  await flush();
  expectPages(0, 10);
  expect(queryAllByText(post(11).title_es)).toHaveLength(1);
});

it('refreshes the loaded pages on focus without cutting off the second page', async () => {
  const secondPage = Array.from({ length: 10 }, (_, i) => post(i + 11));
  const updated = [post(0), ...firstPage, ...secondPage.slice(0, 9)];
  replies.push(json(firstPage), json(secondPage), json(updated), json([post(20)]));
  await openBlog();
  await nextPage();
  expect(getByText(post(20).title_es)).toBeTruthy();

  await act(async () => { refocusScreens(); });
  await flush();
  expect(reads[2]?.get('limit')).toBe('20');
  expect(getByText(post(0).title_es)).toBeTruthy();
  expect(getByText(post(19).title_es)).toBeTruthy();
  await nextPage();
  expect(reads[3]?.get('offset')).toBe('20');
  expect(queryAllByText(post(20).title_es)).toHaveLength(1);
});

it('does not show a boundary article twice when newer posts shift the next page', async () => {
  replies.push(json(firstPage), json([post(10), post(11)]));
  await openBlog();
  await nextPage();
  expect(queryAllByText(post(10).title_es)).toHaveLength(1);
  expect(getByText(post(11).title_es)).toBeTruthy();
  expectPages(0, 10);
});

async function returnToBlog() {
  await act(async () => { refocusScreens(); });
  await flush();
}

it('updates the open article by ID after a failed refresh and a reorder', async () => {
  const edited = { ...post(1), title_es: 'Nuevo título', body_es: 'Contenido corregido' };
  replies.push(json([post(1), post(2)]), failure(), json([post(2), edited]));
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
  replies.push(json([post(1)]), json([post(2)]), json([post(1)]));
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
  replies.push(json([post(1)]), new Promise(resolve => { finish = resolve; }));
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

it('keeps the reader open when the next page arrives without the selected post', async () => {
  let finish!: (response: Response) => void;
  replies.push(json(firstPage), new Promise(resolve => { finish = resolve; }));
  await openBlog();
  await nextPage();
  await press(getByText(post(1).title_es));
  await act(async () => finish(json([post(11)])));
  await flush();
  expect(getByText(post(11).title_es)).toBeTruthy();
  expect(getByText(post(1).body_es)).toBeTruthy();
  expectPages(0, 10);
});

it.each(['es', 'pt', 'en'])('uses the available article fields in %s without replacing translated ones', async language => {
  await i18n.changeLanguage(language);
  const english = language === 'en';
  const row = {
    ...post(1),
    title_es: english ? 'La ciudad' : ' ',
    title_en: english ? '' : 'The city',
    excerpt_es: 'Una excursión',
    excerpt_en: 'A day out',
    body_es: english ? 'Primer día' : '',
    body_en: english ? ' \n ' : 'First day',
  };
  replies.push(json([row]));
  await openBlog();
  const title = english ? row.title_es : row.title_en;
  expect(getByText(english ? row.excerpt_en : row.excerpt_es)).toBeTruthy();
  await press(getByText(title));
  expect(queryAllByText(title)).toHaveLength(2);
  expect(getByText(english ? row.body_es : row.body_en)).toBeTruthy();
  expectPages(0);
});

it('reselects readable text when language changes and a translation arrives on refresh', async () => {
  const partial = { ...post(1), title_en: 'A walk', excerpt_en: '', body_en: ' ' };
  replies.push(json([partial]), json([{ ...partial, body_en: 'On foot' }]));
  await openBlog();
  await press(getByText(partial.title_es));
  await act(async () => { await i18n.changeLanguage('en'); });
  await flush();
  expect(getByText(partial.excerpt_es)).toBeTruthy();
  expect(getByText(partial.body_es)).toBeTruthy();
  expect(queryAllByText(partial.title_en)).toHaveLength(2);
  await returnToBlog();
  expect(getByText('On foot')).toBeTruthy();
  expect(queryAllByText(partial.body_es)).toHaveLength(0);
  expectPages(0, 0);
});

it('leaves no blank line for a missing summary and announces the open title as a heading', async () => {
  const bare = { ...post(1), title_en: '', excerpt_es: ' ', excerpt_en: '', body_en: '' };
  replies.push(json([bare]));
  await openBlog();
  const lines = Array.from(getByText(bare.title_es).parentElement!.children, line => line.textContent?.trim());
  expect(lines).toHaveLength(2);
  expect(lines).not.toContain('');
  await press(getByText(bare.title_es));
  const headings = Array.from(document.querySelectorAll('[role="heading"]'), heading => heading.textContent);
  expect(headings).toContain(bare.title_es);
});

it('opens the article with the one margin of its sheet', async () => {
  replies.push(json([post(1)]));
  await openBlog();
  list.scrolls = [];
  await press(getByText(post(1).title_es));
  // BottomSheet already gives its content the side margin; the article added a second one.
  expect(list.scrolls.length).toBeGreaterThan(0);
  for (const className of list.scrolls) expect(className).not.toMatch(/\b-?[mp][xlr]-/);
});
