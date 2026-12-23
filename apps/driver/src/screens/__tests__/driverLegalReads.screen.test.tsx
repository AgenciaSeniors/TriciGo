import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { i18n } from '@tricigo/i18n';
import { flush, getByText, press, queryAllByText, renderScreen } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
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

afterEach(() => {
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
