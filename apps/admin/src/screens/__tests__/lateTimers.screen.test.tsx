// «Guardado» goes away by itself after 3 seconds. A page that is left before then must take its timer
// with it: in CI, one that fired after the suite had ended failed the whole run with every test green.
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, isDisabled, press, queryAllButtons, renderScreen, typeInto } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import AdminAddressSearch from '@/components/AdminAddressSearch';
import { SupportWaitingBanner } from '@/components/support/SupportWaitingBanner';
import AutomationPage from '@/app/settings/automation/page';
import ExchangeRatePage from '@/app/settings/exchange-rate/page';
import PlatformConfigPage from '@/app/settings/platform-config/page';

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));

const a = (key: string) => tr(key, { ns: 'admin' });
const RATE = { id: 'r1', usd_cup_rate: 900, source: 'manual', is_current: true, fetched_at: '2026-12-23T12:00:00Z', created_at: '2026-12-23T12:00:00Z' };

let backend: FakeSupabase;
/** Holds the answer to the next save until it is called. */
let answer: () => void;
let hold: boolean;

beforeEach(() => {
  hold = false;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [RATE]));
  backend.onPath('/rest/v1/platform_config', (req) => {
    if (req.method === 'GET') return restRowsResponse(req, [{ key: 'auto_resolve_fraud_enabled', value: true }, { key: 'auto_resolve_fraud_hours', value: 5 }]);
    if (!hold) return json(null);
    return new Promise<Response>((resolve) => { answer = () => resolve(json(null)); });
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => vi.useRealTimers());

/** The page, what it says when it saved, and how it is saved with a number. */
const PAGES = [
  ['Automatización', AutomationPage, 'automation.saved', async (value: string) => {
    await typeInto(document.querySelector('input')!, value);
    await press(getButton(a('common.save')));
  }],
  ['Configuración de plataforma', PlatformConfigPage, 'platform_config.saved', async (value: string) => {
    const field = [...document.querySelectorAll('input')].find((input) => input.value === '5' || input.value === '6')!;
    await typeInto(field, value);
    await press(queryAllButtons(a('common.save')).find((button) => !isDisabled(button))!);
  }],
  ['Tasa de cambio', ExchangeRatePage, 'exchange_rate.rate_saved', async (value: string) => {
    await typeInto(document.querySelector('input')!, `95${value}`);
    await press(getButton(a('exchange_rate.set_rate')));
    await press(queryAllButtons(a('exchange_rate.confirm_button')).at(-1)!);
  }],
] as const;

describe.each(PAGES)('«Guardado» in %s', (_name, Page, key, save) => {
  /** The mark next to the button, not the notice, which has its own time. */
  const saved = () => [...document.querySelectorAll('main span, main p')].some((el) => el.textContent === a(key));
  const open = async () => {
    const page = await renderScreen(() => <AdminToastProvider><main><Page /></main></AdminToastProvider>);
    await advance(0);
    return page;
  };

  it('leaves no timer when the page is left', async () => {
    const page = await open();
    await save('6');
    expect(saved()).toBe(true);
    await page.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts no timer when the answer arrives after the page was left', async () => {
    const page = await open();
    hold = true;
    await save('6');
    await page.unmount();
    answer();
    await advance(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stays 3 seconds from the last time it was saved', async () => {
    await open();
    await save('6');
    await advance(2000);
    await save('5');
    await advance(2000);
    expect(saved()).toBe(true);
    await advance(1000);
    expect(saved()).toBe(false);
  });
});

describe('other timers of a page that is left', () => {
  it('the list of addresses', async () => {
    const page = await renderScreen(() => <AdminAddressSearch proximity={{ latitude: 23.13, longitude: -82.36 }} onSelect={() => {}} />);
    const field = document.querySelector('input')!;
    field.focus();
    field.blur();
    // The list closes a moment later, so that a click on a row still lands.
    await advance(0);
    expect(vi.getTimerCount()).toBe(1);
    await page.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the sound of the red banner', async () => {
    const page = await renderScreen(() => <AdminToastProvider><SupportWaitingBanner /></AdminToastProvider>);
    await advance(0);
    window.dispatchEvent(new Event('pointerdown'));
    await page.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
