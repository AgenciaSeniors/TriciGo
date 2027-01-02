import { act } from 'react';
import { Platform } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, getByText, press, queryAllByText, renderScreen } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { scrollViewHolding } from '@tricigo/screen-test/layout';
import PrivacyScreen from '../../../app/profile/privacy';
import TermsScreen from '../../../app/profile/terms';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
} from './support/nativewindColors';
import { startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (original) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await original<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);

interface FallbackProps {
  source: { uri: string };
  onError: () => void;
  onHttpError: () => void;
}

// The browser stub exposes the URI of the mounted
// fallback without navigating anywhere. Each callback belongs to one attempt.
const browser = vi.hoisted(() => ({ latest: null as FallbackProps | null }));
vi.mock('react-native-webview', () => ({
  WebView: (props: FallbackProps) => {
    browser.latest = props;
    return <span>{props.source.uri}</span>;
  },
}));

const row = {
  title_es: 'Documento de prueba',
  title_en: 'Sample document',
  body_es: 'Primer párrafo\n\nSegundo párrafo',
  body_en: 'First paragraph',
};
const unavailable = () => json({ message: 'Unavailable' }, { status: 503 });

const originalOS = Platform.OS;

afterEach(() => {
  (Platform as { OS: string }).OS = originalOS;
  startPhone('light');
  browser.latest = null;
});

describe.each([
  { slug: 'terms', Screen: TermsScreen },
  { slug: 'privacy', Screen: PrivacyScreen },
])('Driver profile → $slug', ({ slug, Screen }) => {
  const url = 'https://tricigo.com/' + slug;

  async function open(...responses: Array<typeof row | null | Response | Promise<Response>>) {
    const backend = installFakeSupabase();
    const reads: string[] = [];
    backend.onPath('/rest/v1/cms_content', req => {
      reads.push(req.method + ' ' + new URLSearchParams(req.path.split('?')[1]).get('slug'));
      const reply = responses.shift();
      if (reply === undefined) throw new Error('Unexpected extra CMS read');
      if (reply instanceof Response || reply instanceof Promise) return reply;
      return restRowsResponse(req, reply ? [{ ...reply, slug }] : []);
    });
    await renderScreen(Screen);
    await flush();
    expect(reads).toEqual(['GET eq.' + slug]);
    return reads;
  }

  // The driver app defaults to light but still honors a saved dark preference.
  it.each(['light', 'dark'] as const)('keeps document paragraphs readable on %s paper', async scheme => {
    startPhone(scheme);
    await open(row);
    const nw = await compileNativewind(allClasses(document.body));
    const paper = scheme === 'dark' ? cubanDark.bg.paper : cubanLight.bg.paper;
    for (const paragraph of row.body_es.split('\n\n')) {
      const el = getByText(paragraph);
      const bg = backgroundBehind(el, nw, scheme, parseColor('#FFFFFF')!);
      expect(hex(bg)).toBe(hex(parseColor(paper)!));
      const fg = over(textColor(el, nw, scheme)!.color, bg);
      expect(contrast(fg, bg), `${hex(fg)} on ${hex(bg)}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(['light', 'dark'] as const)('keeps Retry readable on its orange with the %s theme', async scheme => {
    (Platform as { OS: string }).OS = 'web';
    startPhone(scheme);
    await open(unavailable());
    const nw = await compileNativewind(allClasses(document.body));
    const label = getByText(tr('retry'));
    const bg = backgroundBehind(label, nw, scheme, parseColor('#FFFFFF')!);
    expect(hex(bg)).toBe('#FF4D00');
    const fg = over(textColor(label, nw, scheme)!.color, bg);
    expect(contrast(fg, bg), `${hex(fg)} on ${hex(bg)}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['es', 'en', 'pt'])('offers an external document and keeps Retry on Expo web in %s', async lang => {
    (Platform as { OS: string }).OS = 'web';
    await i18n.changeLanguage(lang);
    const reads = await open(unavailable(), null, row);
    const retry = i18n.t('retry', { ns: 'common' });
    const error = i18n.t('load_error', { ns: 'common' });
    const title = i18n.t('profile.' + slug, { ns: 'common' });

    for (let attempt = 0; attempt < 2; attempt++) {
      expect(document.querySelector('iframe')).toBeNull();
      expect(browser.latest).toBeNull();
      expect(getByText(error)).toBeTruthy();
      const link = document.querySelector('a');
      expect(link?.href).toBe(url);
      expect(link?.textContent).toContain(title);
      expect(link?.textContent).toContain(new URL(url).hostname);
      expect(link?.target).toBe('_blank');
      expect(link?.relList.contains('noopener')).toBe(true);
      expect(link?.relList.contains('noreferrer')).toBe(true);
      await press(getButton(retry));
    }

    expect(reads).toEqual(Array(3).fill('GET eq.' + slug));
    expect(getByText(lang === 'en' ? row.body_en : 'Primer párrafo')).toBeTruthy();
    expect(document.querySelector('a, iframe')).toBeNull();
    expect(queryAllByText(error)).toHaveLength(0);
    expect(queryAllByText(retry)).toHaveLength(0);
  });

  // With the largest text on a small phone, the message, the link and Retry are taller than the screen.
  it('scrolls when the document cannot be read, with a link and a Retry big enough to tap', async () => {
    (Platform as { OS: string }).OS = 'web';
    await open(unavailable());
    const area = scrollViewHolding(tr('load_error'));
    const link = document.querySelector('a')!;
    const retry = getButton(tr('retry'));
    expect(area.contains(link) && area.contains(retry)).toBe(true);
    expect(Number.parseFloat(link.style.minHeight)).toBeGreaterThanOrEqual(44);
    expect(link.style.textDecorationLine).toBe('underline');
    expect(Number.parseFloat(getComputedStyle(retry).minHeight)).toBeGreaterThanOrEqual(44);
  });

  it.each(['onError', 'onHttpError'] as const)('reopens the fallback after %s and another failed read', async failure => {
    const reads = await open(null, unavailable(), row);
    expect(getByText(url)).toBeTruthy();
    const first = browser.latest!;
    await act(async () => { first[failure](); });
    expect(getByText(tr('load_error'))).toBeTruthy();
    await press(getByText(tr('retry')));
    expect(reads).toHaveLength(2);
    expect(getByText(url)).toBeTruthy();
    expect(queryAllByText(tr('load_error'))).toHaveLength(0);

    await act(async () => { first.onError(); });
    expect(getByText(url)).toBeTruthy();
    await act(async () => { browser.latest!.onHttpError(); });
    await press(getByText(tr('retry')));
    expect(reads).toHaveLength(3);
    expect(getByText(row.title_es)).toBeTruthy();
    expect(getByText('Primer párrafo')).toBeTruthy();
    expect(getByText('Segundo párrafo')).toBeTruthy();
    expect(queryAllByText(url)).toHaveLength(0);
  });

  it('tries the fallback if neither language has a readable body', async () => {
    await open({ ...row, body_es: '  \n ', body_en: '' });
    expect(getByText(url)).toBeTruthy();
    expect(queryAllByText(row.title_es)).toHaveLength(0);
  });

  it('uses a nonblank alternate translation before opening the fallback', async () => {
    await i18n.changeLanguage('en');
    await open({ ...row, body_en: ' ', title_en: '  ' });
    expect(getByText(row.title_es)).toBeTruthy();
    expect(getByText('Segundo párrafo')).toBeTruthy();
    expect(browser.latest).toBeNull();
  });

  it('switches languages using the current bilingual row without a new read', async () => {
    const reads = await open(row, unavailable());
    expect(getByText('Primer párrafo')).toBeTruthy();
    await act(async () => { await i18n.changeLanguage('en'); });
    await flush();
    expect(getByText(row.title_en)).toBeTruthy();
    expect(getByText(row.body_en)).toBeTruthy();
    expect(queryAllByText('Primer párrafo')).toHaveLength(0);
    expect(reads).toHaveLength(1);
    expect(browser.latest).toBeNull();
  });

  it('refreshes on return and ignores an older response that finishes last', async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const updated = { ...row, title_es: 'Versión nueva', body_es: 'Contenido actualizado' };
    const reads = await open(row, pending, updated);
    expect(getByText('Primer párrafo')).toBeTruthy();
    await act(async () => { refocusScreens(); });
    await flush();
    expect(getByText('Primer párrafo')).toBeTruthy();
    await act(async () => { refocusScreens(); });
    await flush();
    expect(reads).toHaveLength(3);
    expect(getByText(updated.body_es)).toBeTruthy();
    await act(async () => { finish(unavailable()); });
    await flush();
    expect(getByText(updated.title_es)).toBeTruthy();
    expect(getByText(updated.body_es)).toBeTruthy();
    expect(queryAllByText('Primer párrafo')).toHaveLength(0);
    expect(browser.latest).toBeNull();
  });
});
