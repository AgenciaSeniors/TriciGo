import { act } from 'react';
import { expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getByText, press, queryAllByText, renderScreen } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import BlogScreen from '../../../app/profile/blog';

const post = {
  id: 'sample', is_published: true, published_at: '2026-12-11T14:00:00Z',
  title_es: 'Guía de ruta', excerpt_es: 'Resumen', body_es: 'Primera parada',
  title_en: 'Route guide', excerpt_en: 'Summary', body_en: 'First stop',
};

it.each(['es', 'pt'])('keeps Spanish fields in %s while filling missing ones from English', async (lang) => {
  await i18n.changeLanguage(lang);
  const article = { ...post, excerpt_es: '  ', body_es: '' };
  installFakeSupabase().onPath('/rest/v1/blog_posts', () => json([article]));
  await renderScreen(BlogScreen);
  expect(getByText(post.title_es)).toBeTruthy();
  expect(getByText(post.excerpt_en)).toBeTruthy();
  await press(getByText(post.title_es));
  expect(queryAllByText(post.title_es)).toHaveLength(2);
  expect(getByText(post.body_en)).toBeTruthy();
});

it('shows the Spanish title with an English summary and replaces it after publication', async () => {
  await i18n.changeLanguage('en');
  let article = { ...post, title_en: '  ' };
  installFakeSupabase().onPath('/rest/v1/blog_posts', () => json([article]));
  await renderScreen(BlogScreen);
  expect(getByText(post.excerpt_en)).toBeTruthy();
  await press(getByText(post.title_es));
  expect(queryAllByText(post.title_es)).toHaveLength(2);
  expect(getByText(post.body_en)).toBeTruthy();

  article = post;
  await act(async () => { refocusScreens(); });
  await flush();
  expect(queryAllByText(post.title_en)).toHaveLength(2);
  expect(queryAllByText(post.title_es)).toHaveLength(0);
  expect(getByText(post.body_en)).toBeTruthy();
});

it('keeps a readable body on language change without refetching or inventing an excerpt', async () => {
  await i18n.changeLanguage('es');
  const article = { ...post, body_en: ' \n ', excerpt_es: '', excerpt_en: '' };
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/blog_posts', () => json([article]));
  await renderScreen(BlogScreen);
  await press(getByText(post.title_es));
  expect(getByText(post.body_es)).toBeTruthy();
  await act(async () => { await i18n.changeLanguage('en'); });
  expect(queryAllByText(post.title_en)).toHaveLength(2);
  expect(queryAllByText(post.title_es)).toHaveLength(0);
  expect(getByText(post.body_es)).toBeTruthy();
  expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/blog_posts'))).toHaveLength(1);
});
