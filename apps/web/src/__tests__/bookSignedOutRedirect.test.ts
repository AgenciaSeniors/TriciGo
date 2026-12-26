// ============================================================
// /book sends a person with no saved session to the login before React loads
// (TG-61).
//
// Opened from outside (the welcome and win-back emails link to /book), a phone
// downloaded and ran the whole /book bundle just to learn there was no session
// and go to /login: 4.7 s on a slow phone, against 1 s for /login itself. A
// small script in the /book HTML now looks for the saved session and, when there
// is none, goes to the login right away. React's own guard stays as it was.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AUTH_STORAGE_KEY } from '@tricigo/api/client';
import {
  BOOK_REDIRECT_GUARD_KEY,
  BOOK_REDIRECT_GUARD_MS,
  BOOK_SERVICES,
  BOOK_SIGNED_OUT_TARGET,
  bookSignedOutRedirectScript,
  bookSignedOutTarget,
} from '@/lib/bookSignedOutRedirect';
import { sanitizeReturnTo } from '@/lib/loginReturn';
import BookLayout from '@/app/book/layout';

interface Env {
  stored?: Record<string, string>;
  guard?: number;
  hash?: string;
  search?: string;
  storageThrows?: boolean;
  now?: number;
}

/** Runs the script against fake browser storage and records where it went. */
function run(env: Env = {}) {
  const now = env.now ?? 1_000_000;
  const local = new Map(Object.entries(env.stored ?? {}));
  const session = new Map<string, string>();
  if (env.guard !== undefined) session.set(BOOK_REDIRECT_GUARD_KEY, String(env.guard));
  const store = (m: Map<string, string>) => ({
    getItem: (k: string) => {
      if (env.storageThrows) throw new Error('storage blocked');
      return m.has(k) ? m.get(k)! : null;
    },
    setItem: (k: string, v: string) => {
      if (env.storageThrows) throw new Error('storage blocked');
      m.set(k, v);
    },
  });
  const went: string[] = [];
  const location = { hash: env.hash ?? '', search: env.search ?? '', replace: (to: string) => went.push(to) };
  const FakeDate = { now: () => now };
  new Function('localStorage', 'sessionStorage', 'location', 'Date', bookSignedOutRedirectScript(AUTH_STORAGE_KEY))(
    store(local),
    store(session),
    location,
    FakeDate,
  );
  return { went, guard: session.get(BOOK_REDIRECT_GUARD_KEY) };
}

describe('the /book signed-out redirect script', () => {
  it('without a saved session it goes to the login, the same place as the React guard', () => {
    const { went, guard } = run();
    expect(went).toEqual([BOOK_SIGNED_OUT_TARGET]);
    expect(BOOK_SIGNED_OUT_TARGET).toBe('/login?return=/book');
    expect(guard).toBe('1000000');
  });

  it('with a saved session it stays, and React takes over', () => {
    expect(run({ stored: { [AUTH_STORAGE_KEY]: '{"access_token":"x"}' } }).went).toEqual([]);
  });

  it('after a redirect moments ago it stays, so it can never loop with the login', () => {
    expect(run({ guard: 1_000_000 - 5_000 }).went).toEqual([]);
  });

  it('an old redirect does not stop a new one', () => {
    expect(run({ guard: 1_000_000 - BOOK_REDIRECT_GUARD_MS - 1 }).went).toEqual([BOOK_SIGNED_OUT_TARGET]);
  });

  it('with blocked storage it stays and does not throw', () => {
    expect(run({ storageThrows: true }).went).toEqual([]);
  });

  it('a session arriving in the URL is left for the page', () => {
    expect(run({ hash: '#access_token=a&refresh_token=b' }).went).toEqual([]);
  });
});

describe('the service of the link goes through the login (TG-129)', () => {
  it.each(BOOK_SERVICES)('?service=%s comes back to /book with it, from the script and from the React guard', (service) => {
    const { went } = run({ search: `?utm_source=a&service=${service}` });
    expect(went).toEqual([bookSignedOutTarget(`?utm_source=a&service=${service}`)]);
    const back = new URL(went[0]!, 'https://tricigo.com').searchParams.get('return');
    expect(sanitizeReturnTo(back)).toBe(`/book?service=${service}`);
  });

  // The script had its own reading of the link: it lost the first and took a service from the second.
  it.each([
    ['?service=auto%5Fstandard', '/book?service=auto_standard'],
    ['?next=/foo?service=mensajeria', '/book'],
    ['?next=/foo?service=mensajeria&service=moto_standard', '/book?service=moto_standard'],
  ])('the script reads %s as the page does', (search, back) => {
    expect(run({ search }).went).toEqual([bookSignedOutTarget(search)]);
    expect(new URL(bookSignedOutTarget(search), 'https://tricigo.com').searchParams.get('return')).toBe(back);
  });

  it.each(['?service=nave', '?service=', '?service=moto_standard%20', '?myservice=moto_standard', "?service=moto_standard';alert(1)//", '?service=moto_standard/../x'])(
    'anything else in the link is left out: %s', (search) => {
      expect(run({ search }).went).toEqual([BOOK_SIGNED_OUT_TARGET]);
      expect(bookSignedOutTarget(search)).toBe(BOOK_SIGNED_OUT_TARGET);
    });

  it('they are the services /book draws', () => {
    const page = readFileSync(join(__dirname, '../app/book/page.tsx'), 'utf8');
    const cards = page.slice(page.indexOf('const SERVICE_TYPE_KEYS'), page.indexOf('type SelectionStep'));
    expect([...cards.matchAll(/slug: '([a-z_]+)'/g)].map((m) => m[1])).toEqual([...BOOK_SERVICES]);
    expect(page).toContain('router.replace(bookSignedOutTarget(window.location.search))');
  });
});

describe('/book layout', () => {
  it('puts the script, with the session key of the web client, before the page', () => {
    const html = renderToString(
      React.createElement(BookLayout, null, React.createElement('main', null, 'PAGE')),
    );
    const script = html.indexOf('<script>');
    expect(script).toBeGreaterThanOrEqual(0);
    expect(html).toContain(JSON.stringify(AUTH_STORAGE_KEY));
    expect(script).toBeLessThan(html.indexOf('PAGE'));
  });
});
