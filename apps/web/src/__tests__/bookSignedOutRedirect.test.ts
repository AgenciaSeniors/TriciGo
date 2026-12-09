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

import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AUTH_STORAGE_KEY } from '@tricigo/api/client';
import {
  BOOK_REDIRECT_GUARD_KEY,
  BOOK_REDIRECT_GUARD_MS,
  BOOK_SIGNED_OUT_TARGET,
  bookSignedOutRedirectScript,
} from '@/lib/bookSignedOutRedirect';
import BookLayout from '@/app/book/layout';

interface Env {
  stored?: Record<string, string>;
  guard?: number;
  hash?: string;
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
  const location = { hash: env.hash ?? '', replace: (to: string) => went.push(to) };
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
