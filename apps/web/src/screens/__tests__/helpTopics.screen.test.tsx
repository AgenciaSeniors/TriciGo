// ============================================================
// The questions of Help and of Support: search, links to one question and the
// way out to a person (TG-18). components/HelpTopics.
//
// Before, the search looked for the text as typed ("viaje cancelar" found
// nothing), nobody heard how many answers were left, and no question could be
// shared: the only address was the page's.
// ============================================================

import { act, type ReactNode } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n/web';
import { flush, getButton, getField, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

import HelpPage from '@/app/profile/help/page';
import SupportPage from '@/app/support/page';
import { useProfileHelpTopics, useSupportTopics, type HelpTopic } from '@/lib/support-faq';

const web = (key: string, values?: Record<string, unknown>) => String(i18n.t(`web:${key}`, values));
const CANCEL = tr('help.q3_question', { ns: 'web' });
const LOST = tr('help.q6_question', { ns: 'web' });
const PRICE = tr('profile.faq_q2');

const field = () => getField(tr('profile.help_search_faqs')) as HTMLInputElement;
const questions = () => [...document.querySelectorAll('main h3')].map((h) => h.textContent);
/** What a screen reader hears when the number of answers changes. */
const announced = () => document.getElementById(field().getAttribute('aria-describedby')!)!.querySelector('[role="status"]')!.textContent;
const isOpen = (question: string) => getButton(question).getAttribute('aria-expanded') === 'true';

function goToHash(hash: string) {
  window.history.replaceState(null, '', hash || window.location.pathname);
}

const scrolledTo: Element[] = [];

beforeEach(() => {
  scrolledTo.length = 0;
  Element.prototype.scrollIntoView = function scrollIntoView() { scrolledTo.push(this); };
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

afterEach(async () => {
  goToHash('');
  vi.restoreAllMocks();
  await act(async () => { await i18n.changeLanguage('es'); });
});

describe('search', () => {
  it.each([
    'viaje cancelo',
    'CANCELO',
    '¿cancelo?',
    'cancelo,   viaje',
  ])('finds the question whatever the order, the capitals and the punctuation: "%s"', async (typed) => {
    await renderScreen(HelpPage);
    await typeInto(field(), typed);
    expect(questions()).toEqual([CANCEL]);
    expect(announced()).toBe('1 respuesta');
  });

  it('finds an accented word typed without the accent, and the other way round', async () => {
    await renderScreen(HelpPage);
    await typeInto(field(), 'vehiculo');
    expect(questions()).toContain(LOST);
    await typeInto(field(), 'precío');
    expect(questions()).toContain(PRICE);
  });

  it('says how many questions there are, and announces only a search', async () => {
    await renderScreen(HelpPage);
    const all = questions().length;
    expect(announced()).toBe('');
    expect(screenText()).toContain(`${all} respuestas`);
    await typeInto(field(), 'viaje');
    const left = questions().length;
    expect(left).toBeGreaterThan(1);
    expect(left).toBeLessThan(all);
    expect(announced()).toBe(`${left} respuestas`);
    // Only spaces or signs are not a search.
    await typeInto(field(), ' ¿ ');
    expect(questions()).toHaveLength(all);
    expect(announced()).toBe('');
  });

  it.each(['en', 'pt'] as const)('counts in %s', async (language) => {
    await i18n.changeLanguage(language);
    await renderScreen(HelpPage);
    await typeInto(getField(String(i18n.t('common:profile.help_search_faqs'))), 'SOS');
    const status = [...document.querySelectorAll('[role="status"]')].map((el) => el.textContent).filter(Boolean);
    expect(status).toEqual([web('help.results', { count: 1 })]);
    expect(status[0]).not.toContain('respuesta ');
  });

  it('clears with one press and gives the field back the focus', async () => {
    await renderScreen(HelpPage);
    const all = questions().length;
    expect(document.querySelector(`[aria-label="${web('help.clear_search')}"]`)).toBeNull();
    await typeInto(field(), 'precio');
    await press(getButton(web('help.clear_search')));
    expect(field().value).toBe('');
    expect(questions()).toHaveLength(all);
    expect(document.activeElement).toBe(field());
  });

  it('the search key of the phone hides the keyboard, which covers the answers', async () => {
    await renderScreen(HelpPage);
    field().focus();
    await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(document.activeElement).not.toBe(field());
  });

  it('when nothing matches: a person to write to, and a way back to the questions', async () => {
    await renderScreen(HelpPage);
    const all = questions().length;
    await typeInto(field(), 'no llega el código por sms');
    expect(questions()).toEqual([]);
    expect(announced()).toBe(tr('profile.help_no_faq_results'));
    const write = [...document.querySelectorAll('main a')].find((a) => a.textContent === web('help.write_support'))!;
    expect(document.querySelector(write.getAttribute('href')!)?.textContent).toContain('soporte@tricigo.com');
    // Inside the page: "Borrar la búsqueda" is written on the button and names the ✕ too.
    await press([...document.querySelectorAll<HTMLElement>('main button')].find((b) => b.textContent === web('help.clear_search'))!);
    expect(questions()).toHaveLength(all);
  });
});

describe('a link to one question', () => {
  it('opens that question, in view and with the focus', async () => {
    goToHash('#objeto-perdido');
    await renderScreen(HelpPage);
    await flush();
    expect(isOpen(LOST)).toBe(true);
    expect(document.activeElement).toBe(getButton(LOST));
    expect(scrolledTo).toEqual([document.getElementById('objeto-perdido')]);
  });

  it('opens it from another link of the page, also when a search hid it', async () => {
    await renderScreen(HelpPage);
    await typeInto(field(), 'precio');
    expect(questions()).not.toContain(LOST);
    goToHash('#objeto-perdido');
    await act(async () => { window.dispatchEvent(new HashChangeEvent('hashchange')); });
    await flush();
    expect(field().value).toBe('');
    expect(isOpen(LOST)).toBe(true);
    expect(isOpen(PRICE)).toBe(false);
  });

  it.each(['#contacto', '#no-existe', '#%E0%A4%A', '#"><img src=x>', '#'])('leaves the questions as they are for %s', async (hash) => {
    goToHash(hash);
    await renderScreen(HelpPage);
    await flush();
    expect(document.querySelectorAll('main [aria-expanded="true"]')).toHaveLength(0);
    expect(scrolledTo).toEqual([]);
  });

  it('keeps the question open and the focus where it is when the language arrives later', async () => {
    goToHash('#objeto-perdido');
    await renderScreen(HelpPage);
    await flush();
    await press(getButton(CANCEL));
    getButton(CANCEL).focus();
    await act(async () => { await i18n.changeLanguage('pt'); });
    expect(isOpen(web('help.q3_question'))).toBe(true);
    expect(isOpen(web('help.q6_question'))).toBe(false);
    expect(document.activeElement).toBe(getButton(web('help.q3_question')));
    expect(scrolledTo).toHaveLength(1);
  });

  it('copies the public address, which opens for anybody', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
    await renderScreen(HelpPage);
    await press(getButton(LOST));
    await press(getButton(web('help.copy_link')));
    expect(writeText.mock.calls).toEqual([['https://tricigo.com/support#objeto-perdido']]);
    const said = () => [...document.querySelectorAll('#objeto-perdido [role="status"]')].map((el) => el.textContent);
    expect(said()).toEqual([web('track.share_link_copied')]);
    // Another question starts without the message of this one.
    await press(getButton(CANCEL));
    expect(document.querySelector('#cancelar [role="status"]')!.textContent).toBe('');
    vi.unstubAllGlobals();
  });

  it('shows the address to copy by hand where the browser refuses', async () => {
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: undefined } }));
    await renderScreen(HelpPage);
    await press(getButton(LOST));
    await press(getButton(web('help.copy_link')));
    expect(document.querySelector('#objeto-perdido [role="status"]')!.textContent).toContain('https://tricigo.com/support#objeto-perdido');
    vi.unstubAllGlobals();
  });

  it('every question of Help is also in Support, where its link leads, and no address repeats', async () => {
    let help: HelpTopic[] = [];
    let support: HelpTopic[] = [];
    await renderScreen(() => { help = useProfileHelpTopics(); support = useSupportTopics(); return null; });
    const ids = support.map((topic) => topic.id);
    expect(help.map((topic) => topic.id).filter((id) => !ids.includes(id))).toEqual([]);
    // The link says what was shared, not only the same subject (the payment answer was another one).
    for (const topic of help) {
      expect(support.find((other) => other.id === topic.id)?.answer, topic.id).toBe(topic.answer);
    }
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });
});

it('keeps the question just tapped where it was when the one above it closes', async () => {
  const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
  await renderScreen(HelpPage);
  await press(getButton(PRICE));
  expect(scrollBy).not.toHaveBeenCalled();
  const lost = getButton(LOST);
  // The answer that closes above it is 140px tall.
  const tops = [600, 460];
  vi.spyOn(lost, 'getBoundingClientRect').mockImplementation(() => ({ top: tops.shift() ?? 460 }) as DOMRect);
  await press(lost);
  expect(isOpen(PRICE)).toBe(false);
  expect(scrollBy.mock.calls).toEqual([[{ top: -140, behavior: 'instant' }]]);
});

describe('/support, whose questions work before the JavaScript arrives', () => {
  const topic = (id: string) => document.getElementById(id) as HTMLDetailsElement;
  const openOnes = () => [...document.querySelectorAll<HTMLDetailsElement>('main details[open]')].map((d) => d.id);

  it.each([
    ['es', 'precio', 'CODIGO PROMOCIONAL'],
    ['en', 'price', 'PROMO CODE'],
    ['pt', 'preco', 'CODIGO PROMOCIONAL'],
  ])('finds price and promo answers without signing in, even after an empty search (%s)', async (language, price, promo) => {
    await i18n.changeLanguage(language);
    await renderScreen(SupportPage);
    const search = getField(String(i18n.t('common:profile.help_search_faqs')));
    await typeInto(search, price);
    expect(topic('precio')).not.toBeNull();
    await press(topic('precio').querySelector('summary')!);
    expect(openOnes()).toEqual(['precio']);
    expect(topic('precio').querySelector('p')?.textContent).toBe(web('support.faq_a2'));

    await typeInto(search, 'zzzzzz');
    expect(document.querySelector('main details')).toBeNull();
    expect(document.getElementById(search.getAttribute('aria-describedby')!)?.textContent)
      .toContain(i18n.t('common:profile.help_no_faq_results'));

    await typeInto(search, promo);
    const code = topic('codigo-promocional');
    expect(code).not.toBeNull();
    await press(code.querySelector('summary')!);
    expect(openOnes()).toEqual(['codigo-promocional']);
    expect(code.querySelector('p')?.textContent)
      .toBe(web('help.promo_answer', { apply: i18n.t('rider:ride.apply_promo') }));
  });

  it('opens one question at a time and closes it with a second press', async () => {
    await renderScreen(SupportPage);
    await press(topic('precio').querySelector('summary')!);
    expect(openOnes()).toEqual(['precio']);
    await press(topic('cancelar').querySelector('summary')!);
    expect(openOnes()).toEqual(['cancelar']);
    await press(topic('cancelar').querySelector('summary')!);
    expect(openOnes()).toEqual([]);
  });

  it('follows a question the browser opened on its own ("find in page")', async () => {
    await renderScreen(SupportPage);
    await act(async () => { topic('sos').open = true; await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(openOnes()).toEqual(['sos']);
    await press(topic('precio').querySelector('summary')!);
    expect(openOnes()).toEqual(['precio']);
  });

  it('keeps open the question a person opened before the page was ready', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = renderToString(<SupportPage />);
    topic('precio').open = true;
    let root!: Root;
    await act(async () => { root = hydrateRoot(container, <SupportPage />); });
    await flush();
    expect(openOnes()).toEqual(['precio']);
    await press(topic('sos').querySelector('summary')!);
    expect(openOnes()).toEqual(['sos']);
    await act(async () => { root.unmount(); });
  });
});
