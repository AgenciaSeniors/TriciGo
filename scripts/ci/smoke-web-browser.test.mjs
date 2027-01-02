// Tests the checks of smoke-web-browser.mjs on fixed pages served from memory, without a Next
// build: a clean page passes, and each kind of breakage the smoke must catch is caught, also when
// it shows up during the final wait, content a page must show that disappears during it included.
// An image or a font of another site that does not answer must not fail a page, a local one must.
// Also its arguments and how it finds the standalone server of each app. Needs the Chromium
// headless shell (`pnpm exec playwright install --only-shell chromium`).
//   node --test scripts/ci/smoke-web-browser.test.mjs
// build.yml runs the PR's copy of this test after the smoke, which runs master's copy of the
// script: a broken check is caught here before it reaches master.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { chromium } from '@playwright/test';
import { adminPages, findServers, inspectPage, parseArgs, webPages } from './smoke-web-browser.mjs';

const doc = (body) =>
  '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">' +
  `<title>fixture</title></head><body>${body}</body></html>`;

const PAGES = {
  '/clean': doc('<main><h1>Todo bien</h1><p>Contenido.</p></main>'),
  // The site sets smooth scrolling on <html>: a narrow page must still pass, a wide one must fail.
  '/smooth-narrow': doc('<style>html{scroll-behavior:smooth}</style><h1>Angosta</h1>'),
  '/smooth-wide': doc('<style>html{scroll-behavior:smooth}</style><h1>Ancha</h1><div style="width:600px">caja</div>'),
  '/global-error': doc('<h1>Algo salió mal</h1><p>Ha ocurrido un error inesperado. Nuestro equipo ha sido notificado.</p>'),
  '/book-error': doc('<h2>Error al cargar la reserva</h2>'),
  '/panel-global-error': doc('<h1>Error</h1><p>Algo salió mal</p><button>Intentar de nuevo</button>'),
  // A page that only says "Error" somewhere is not the panel's error boundary.
  '/error-word': doc('<h1>Error</h1><p>Código de error de la tarjeta.</p>'),
  '/client-crash': doc('<h2>Application error: a client-side exception has occurred (see the browser console).</h2>'),
  '/console-error': doc('<h1>x</h1><script>console.error("fixture console error")</script>'),
  // Logged 700 ms after load: after the network went idle (500 ms) and the checks ran.
  '/late-console-error': doc('<h1>x</h1><script>setTimeout(() => console.error("fixture late error"), 700)</script>'),
  '/uncaught': doc('<h1>x</h1><script>setTimeout(() => { throw new Error("fixture throw"); }, 0)</script>'),
  '/missing-asset': doc('<h1>x</h1><img src="/no-such-image.png" alt="">'),
  '/hidden-suspense': doc('<h1>x</h1><div hidden id="S:0"><p>tarde</p></div>'),
  '/revealed-suspense': doc(
    '<h1>x</h1><div hidden id="S:0"><p>tarde</p></div>' +
      '<script>setTimeout(() => document.getElementById("S:0").remove(), 150)</script>',
  ),
  // Fine when the checks start; breakLater() breaks it during the final wait.
  '/breaks-later': doc(
    '<main><h1>Bien por ahora</h1></main><script>window.breakPage = {' +
      'wide: () => document.body.insertAdjacentHTML("beforeend", \'<div style="width:600px">caja tardía</div>\'),' +
      'boundary: () => { document.body.innerHTML = "<h1>Algo salió mal</h1><p>Ha ocurrido un error inesperado.</p>"; },' +
      'suspense: () => document.body.insertAdjacentHTML("beforeend", \'<div hidden id="S:7"><p>tarde</p></div>\'),' +
      'vanish: () => document.querySelector("main").remove(),' +
      '};</script>',
  ),
  // The panel's /login, with the phone field the web's /book lands on. breakLater() empties it, or
  // leaves it for another page.
  '/login': doc(
    '<main><h1>Panel</h1><form><input type="email"><input type="password"><input type="tel">' +
      '<button type="submit">Entrar</button></form></main><script>window.breakPage = {' +
      'vanish: () => document.querySelector("main").remove(),' +
      'leave: () => location.assign("/clean"),' +
      '};</script>',
  ),
  // Nothing a page must show: the check of every page of the smoke has something to report here.
  '/empty': doc(''),
  // The web's /blog and /transporte, with the link each one must list (a post is a card: an <a>
  // around an <article>, as in the real list). breakLater('hide') hides it and leaves it in the DOM.
  '/blog-list': doc(
    '<main><h1>Blog</h1><a href="/blog/primer-post"><article><h2>Primer post</h2></article></a></main>' +
      '<script>window.breakPage = {' +
      'hide: () => { document.querySelector(\'a[href="/blog/primer-post"]\').hidden = true; },' +
      '};</script>',
  ),
  '/transporte-list': doc(
    '<main><h1>Transporte</h1><a href="/transporte/aeropuerto-la-habana">Aeropuerto</a>' +
      '<a href="/transporte/la-habana">La Habana</a></main><script>window.breakPage = {' +
      'hide: () => { document.querySelector(\'a[href="/transporte/la-habana"]\').hidden = true; },' +
      '};</script>',
  ),
  // Those links in the DOM, none of them visible: hidden, visibility:hidden, display:none, and
  // inside a hidden parent.
  '/hidden-links': doc(
    '<main><h1>Listas</h1><a hidden href="/blog/oculto">a</a>' +
      '<a style="visibility:hidden" href="/blog/invisible">b</a>' +
      '<a style="display:none" href="/transporte/la-habana">c</a>' +
      '<div hidden><a href="/transporte/pinar-del-rio">d</a></div></main>',
  ),
  // A hidden link before a visible one: the page opened next is the visible one's.
  '/hidden-first-links': doc(
    '<main><h1>Listas</h1><a hidden href="/blog/oculto">a</a><a href="/blog/visible">b</a>' +
      '<a style="display:none" href="/transporte/la-habana">c</a><a href="/transporte/matanzas">d</a></main>',
  ),
  // A hidden copy of what a page must show before the visible one: the visible one counts.
  '/hidden-copy-first': doc('<h1 hidden>Copia oculta</h1><main><h1>Visible</h1></main>'),
  '/forgot-password': doc(
    '<p hidden>texto de forgot_password.title</p><main><h1>texto de forgot_password.title</h1>' +
      '<form><input type="email" hidden><input type="email"></form></main>',
  ),
  // The messages of a failed lookup, hidden and shown: only a shown one names the lookup.
  '/hidden-load-errors': doc(
    '<main><h1>x</h1><p hidden>texto de track.error_loading</p><p hidden>texto de invitation.load_error</p></main>',
  ),
  '/load-errors': doc('<main><h1>x</h1><p>texto de track.error_loading</p><p>texto de invitation.load_error</p></main>'),
  '/local-unavailable-asset': doc('<h1>x</h1><img src="/unavailable.png" alt="">'),
  // An image of another site that is down, and one that fails only the first time it is asked for.
  '/external-image-down': () => doc(`<h1>x</h1><img src="${external}/down/cover.png" alt="">`),
  '/external-image-flaky': () => doc(`<h1>x</h1><img src="${external}/flaky/direct.png" alt="">`),
  // A font of another site that is down, and Google Fonts imported as the panel's globals.css does,
  // with Google unreachable (see GOOGLE_DOWN): neither may reach the network.
  '/external-font-down': () =>
    doc(
      `<style>@font-face{font-family:Gone;src:url(${external}/down/font.woff2) format("woff2")}` +
        'h1{font-family:Gone,sans-serif}</style><h1>x</h1>',
    ),
  '/google-fonts': doc(
    "<style>@import url('https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;600&display=swap');" +
      'h1{font-family:"Instrument Sans",sans-serif}</style><h1>x</h1>',
  ),
  // Images of another site through the local optimizer, as next/image asks for them.
  '/optimized-down': () => doc(`<h1>x</h1><img src="${optimized('/down/opt.png')}" alt="">`),
  '/optimized-flaky': () => doc(`<h1>x</h1><img src="${optimized('/flaky/opt.png')}" alt="">`),
  '/optimized-broken': () => doc(`<h1>x</h1><img src="${optimized('/ok/broken.png', '&broken=1')}" alt="">`),
  '/optimized-not-allowed': () => doc(`<h1>x</h1><img src="${optimized('/ok/rejected.png', '&reject=1')}" alt="">`),
};

// A 1×1 PNG, what the external site answers when it is up.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const optimized = (externalPath, extra = '') =>
  `/_next/image?url=${encodeURIComponent(external + externalPath)}&w=64&q=75${extra}`;

// Requests per path to the external site. /down/* never answers 200; /flaky/* fails the first
// request; /ok/* always answers.
const externalHits = new Map();

// The local optimizer: downloads the external image like next/image does, and answers Next's
// error when the download fails. broken=1 is an optimizer that fails on its own (sharp gone);
// reject=1 is a URL that remotePatterns does not allow.
async function optimizer(url, res) {
  if (url.searchParams.has('broken')) return res.writeHead(500, { 'content-type': 'text/plain' }).end('Internal Server Error');
  if (url.searchParams.has('reject')) return res.writeHead(400, { 'content-type': 'text/plain' }).end('"url" parameter is not allowed');
  try {
    const upstream = await fetch(url.searchParams.get('url'));
    if (!upstream.ok) {
      return res
        .writeHead(upstream.status, { 'content-type': 'text/plain' })
        .end('"url" parameter is valid but upstream response is invalid');
    }
    res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    res.writeHead(500, { 'content-type': 'text/plain' }).end('Internal Server Error');
  }
}

// Google Fonts does not answer in these tests: its hosts resolve to a closed port, as when Google
// is down or blocked. A request that reached the network would log ERR_CONNECTION_REFUSED.
const GOOGLE_DOWN = '--host-resolver-rules=MAP fonts.googleapis.com 127.0.0.1:9, MAP fonts.gstatic.com 127.0.0.1:9';

let server;
let externalServer;
let base;
let external;
let browser;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    const page = typeof PAGES[path] === 'function' ? PAGES[path]() : PAGES[path];
    if (path === '/status-500') {
      res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' }).end(doc('<h1>500</h1>'));
    } else if (path === '/unavailable.png') {
      res.writeHead(503, { 'content-type': 'text/plain' }).end('unavailable');
    } else if (path === '/_next/image') {
      optimizer(url, res);
    } else if (page) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    }
  });
  // Another origin (another port): tricigo.com, Supabase Storage or a font host.
  externalServer = http.createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const hits = (externalHits.get(path) ?? 0) + 1;
    externalHits.set(path, hits);
    if (path.startsWith('/down/') || (path.startsWith('/flaky/') && hits === 1)) {
      res.writeHead(503, { 'content-type': 'text/plain' }).end('unavailable');
    } else {
      res.writeHead(200, { 'content-type': 'image/png' }).end(PNG);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => externalServer.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  external = `http://127.0.0.1:${externalServer.address().port}`;
  browser = await chromium.launch({ args: [GOOGLE_DOWN] });
});

after(async () => {
  await browser?.close();
  await new Promise((resolve) => server?.close(resolve));
  await new Promise((resolve) => externalServer?.close(resolve));
});

const inspect = (path, options = {}) =>
  inspectPage(browser, base + path, { suspenseTimeoutMs: 600, settleMs: 500, onNote: () => {}, ...options });

// A check that runs `check` and then breaks the page (window.breakPage[how]) 300 ms after it
// returns: inside the final wait of inspectPage, which comes after the page's own check. Only the
// first call breaks it; the call after the final wait (settled) only runs `check`.
const breakLater =
  (how, check = async () => []) =>
  async (page, phase = {}) => {
    const problems = await check(page, phase);
    if (!phase.settled) await page.evaluate((key) => setTimeout(() => window.breakPage[key](), 300), how);
    return problems;
  };

// The texts the checks of the smoke look for. The fixture /login's button says "Entrar"; any other
// text is one no fixture shows.
const text = (key) => ({ 'login.login_button': 'Entrar' })[key] ?? `texto de ${key}`;
const pageCheck = (pages, path) => pages(text).find((spec) => spec.path === path).check;

function assertCaught(problems, pattern) {
  assert.ok(
    problems.some((problem) => pattern.test(problem)),
    `expected a problem matching ${pattern}, got ${JSON.stringify(problems)}`,
  );
}

describe('smoke-web-browser checks', { concurrency: true }, () => {
  test('a clean page has no problem', async () => {
    assert.deepEqual(await inspect('/clean'), []);
  });

  test('a narrow page with smooth scrolling has no problem', async () => {
    assert.deepEqual(await inspect('/smooth-narrow'), []);
  });

  test('a streamed boundary that gets revealed has no problem', async () => {
    assert.deepEqual(await inspect('/revealed-suspense'), []);
  });

  test("the page's own check is reported", async () => {
    assert.deepEqual(await inspect('/clean', { check: async () => ['own check failed'] }), ['own check failed']);
  });

  test('sideways scrolling at 360 px, with smooth scrolling on <html>', async () => {
    const problems = await inspect('/smooth-wide');
    assertCaught(problems, /^scrolls sideways at 360 px .*right=6\d\dpx "caja"/);
  });

  test('global-error.tsx', async () => {
    assertCaught(await inspect('/global-error'), /error boundary global-error\.tsx/);
  });

  test("the panel's global-error.tsx", async () => {
    assertCaught(await inspect('/panel-global-error'), /error boundary the panel's global-error\.tsx/);
  });

  test('an "Error" heading alone is not the error boundary', async () => {
    assert.deepEqual(await inspect('/error-word'), []);
  });

  test('book/error.tsx', async () => {
    assertCaught(await inspect('/book-error'), /error boundary book\/error\.tsx/);
  });

  test("Next's client crash page", async () => {
    assertCaught(await inspect('/client-crash'), /client crash page/);
  });

  test('a console error', async () => {
    assertCaught(await inspect('/console-error'), /^console error: fixture console error/);
  });

  test('a console error logged after the page settled', async () => {
    assertCaught(await inspect('/late-console-error', { settleMs: 1000 }), /^console error: fixture late error/);
  });

  test('an uncaught exception', async () => {
    assertCaught(await inspect('/uncaught'), /^uncaught exception: Error: fixture throw/);
  });

  test('a request that fails (404 image)', async () => {
    assertCaught(await inspect('/missing-asset'), /^console error: Failed to load resource.*404/);
  });

  test('a streamed Suspense boundary left hidden', async () => {
    assertCaught(await inspect('/hidden-suspense'), /^1 streamed Suspense boundary\(ies\) still hidden/);
  });

  test('a document that does not answer 200', async () => {
    assertCaught(await inspect('/status-500'), /^the document answered 500, expected 200/);
  });

  test('a page that only breaks during the final wait is fine before it breaks', async () => {
    assert.deepEqual(await inspect('/breaks-later', { settleMs: 1000 }), []);
  });

  test('sideways scrolling that starts during the final wait', async () => {
    assertCaught(
      await inspect('/breaks-later', { check: breakLater('wide'), settleMs: 1000 }),
      /^scrolls sideways at 360 px .*"caja tardía"/,
    );
  });

  test('the error boundary shown during the final wait', async () => {
    assertCaught(
      await inspect('/breaks-later', { check: breakLater('boundary'), settleMs: 1000 }),
      /error boundary global-error\.tsx/,
    );
  });

  test('a streamed Suspense boundary left hidden during the final wait', async () => {
    assertCaught(
      await inspect('/breaks-later', { check: breakLater('suspense'), settleMs: 1000 }),
      /^1 streamed Suspense boundary\(ies\) still hidden/,
    );
  });

  test('a local resource that fails is still caught, also when the failure could be passing', async () => {
    assertCaught(await inspect('/local-unavailable-asset'), /^console error: Failed to load resource.*503/);
  });
});

// The real checks of the smoke's pages, on fixtures that show what they look for and then lose it
// during the final wait.
describe('smoke-web-browser content that must remain', { concurrency: true }, () => {
  test("the panel's /login check passes on a login page that stays", async () => {
    assert.deepEqual(await inspect('/login', { check: pageCheck(adminPages, '/login'), settleMs: 1000 }), []);
  });

  test('required login content must remain after settling', async () => {
    const check = breakLater('vanish', pageCheck(adminPages, '/login'));
    assert.deepEqual(await inspect('/login', { check, settleMs: 1000 }), [
      'after the final wait: /login does not show the e-mail and password fields and its button',
    ]);
  });

  test('a visitor sent to /login who is taken elsewhere during the final wait', async () => {
    const check = breakLater('leave', pageCheck(webPages, '/book'));
    assert.deepEqual(await inspect('/login', { check, settleMs: 1000 }), [
      'after the final wait: did not send a visitor without a session to /login (now at /clean)',
    ]);
  });

  test('a heading that disappears during the final wait', async () => {
    const check = breakLater('vanish', pageCheck(webPages, '/'));
    assert.deepEqual(await inspect('/breaks-later', { check, settleMs: 1000 }), [
      'after the final wait: no visible <h1>',
    ]);
  });

  test("the web's /blog and /transporte checks pass on lists that stay", async () => {
    assert.deepEqual(await inspect('/blog-list', { check: pageCheck(webPages, '/blog'), settleMs: 1000 }), []);
    assert.deepEqual(await inspect('/transporte-list', { check: pageCheck(webPages, '/transporte'), settleMs: 1000 }), []);
  });

  test('the only blog post link, hidden during the final wait and still in the DOM', async () => {
    const check = breakLater('hide', pageCheck(webPages, '/blog'));
    assert.deepEqual(await inspect('/blog-list', { check, settleMs: 1000 }), [
      'after the final wait: lists no post (/blog/<slug> link): the blog query returned nothing, or Supabase did not answer',
    ]);
  });

  test('the only province link, hidden during the final wait and still in the DOM', async () => {
    const check = breakLater('hide', pageCheck(webPages, '/transporte'));
    assert.deepEqual(await inspect('/transporte-list', { check, settleMs: 1000 }), [
      'after the final wait: lists no province (/transporte/<slug> link)',
    ]);
  });

  test('links in the DOM that are not visible do not count', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/hidden-links`);
      assert.deepEqual(await pageCheck(webPages, '/blog')(page, { settled: true }), [
        'lists no post (/blog/<slug> link): the blog query returned nothing, or Supabase did not answer',
      ]);
      assert.deepEqual(await pageCheck(webPages, '/transporte')(page, { settled: true }), [
        'lists no province (/transporte/<slug> link)',
      ]);
    } finally {
      await page.close();
    }
  });

  test('the post and the province opened next are those of visible links', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/hidden-first-links`);
      const pages = webPages(text);
      const spec = (key) => pages.find((s) => s.path === key || s.label === key);
      assert.deepEqual(await spec('/blog').check(page, { settled: true }), []);
      assert.deepEqual(await spec('/transporte').check(page, { settled: true }), []);
      assert.equal(spec('first blog post').path(), '/blog/visible');
      assert.equal(spec('province page').path(), '/transporte/matanzas');
    } finally {
      await page.close();
    }
  });

  test('a hidden copy before the visible content does not fail the check', async () => {
    assert.deepEqual(await inspect('/hidden-copy-first', { check: pageCheck(webPages, '/') }), []);
    assert.deepEqual(await inspect('/forgot-password', { check: pageCheck(adminPages, '/forgot-password') }), []);
  });

  test('only a shown message of a failed lookup is reported as the lookup failing', async () => {
    const track = pageCheck(webPages, `/track/share/${'0'.repeat(24)}`);
    const invitation = pageCheck(adminPages, `/invitacion/${'0'.repeat(64)}`);
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/hidden-load-errors`);
      assert.deepEqual(await track(page, { settled: true }), ['does not show "texto de track.invalid_link"']);
      assert.deepEqual(await invitation(page, { settled: true }), ['does not show "texto de invitation.not_found"']);
      await page.goto(`${base}/load-errors`);
      assert.deepEqual(await track(page, { settled: true }), [
        'shows "texto de track.error_loading": the share-link lookup failed',
      ]);
      assert.deepEqual(await invitation(page, { settled: true }), [
        'shows "texto de invitation.load_error": the invitation lookup failed',
      ]);
    } finally {
      await page.close();
    }
  });

  // After the final wait each check is called again with { settled: true }: it reads the page as it
  // is, without waiting again for what it looks for (that wait, up to 20 s, would let content that
  // disappeared come back unseen, and would slow every page that fails).
  test("after the final wait, every page's check reads the page without waiting", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/empty`);
      const failures = [];
      for (const [app, pages] of [['web', webPages], ['admin', adminPages]]) {
        for (const spec of pages(text)) {
          const name = `${app} ${spec.label ?? spec.path}`;
          const started = Date.now();
          const problems = await Promise.race([
            spec.check(page, { settled: true }),
            new Promise((resolve) => setTimeout(() => resolve(null), 2000)),
          ]);
          if (problems === null) failures.push(`${name}: still waiting after 2 s`);
          else if (problems.length === 0) failures.push(`${name}: reported nothing on an empty page`);
          else if (Date.now() - started > 2000) failures.push(`${name}: took ${Date.now() - started} ms`);
        }
      }
      assert.deepEqual(failures, []);
    } finally {
      await page.close();
    }
  });
});

describe('smoke-web-browser external images and fonts', { concurrency: true }, () => {
  test('an image of another site that is down does not fail the page, and is never asked for', async () => {
    assert.deepEqual(await inspect('/external-image-down'), []);
    assert.equal(externalHits.get('/down/cover.png') ?? 0, 0);
  });

  test('an image of another site that fails for a while: three runs, three passes', async () => {
    for (let run = 0; run < 3; run++) assert.deepEqual(await inspect('/external-image-flaky'), []);
    assert.equal(externalHits.get('/flaky/direct.png') ?? 0, 0);
  });

  test('a font of another site that is down does not fail the page, and is never asked for', async () => {
    assert.deepEqual(await inspect('/external-font-down'), []);
    assert.equal(externalHits.get('/down/font.woff2') ?? 0, 0);
  });

  test('Google Fonts that does not answer does not fail the page: it never reaches the network', async () => {
    assert.deepEqual(await inspect('/google-fonts'), []);
  });

  test('an optimized image whose external source is down gets the placeholder, with a note', async () => {
    const notes = [];
    assert.deepEqual(await inspect('/optimized-down', { onNote: (note) => notes.push(note) }), []);
    assert.equal(notes.length, 1, JSON.stringify(notes));
    assert.match(notes[0], /\/down\/opt\.png did not answer \(status 503\)/);
  });

  test('an optimized image whose external source failed once goes through the optimizer again', async () => {
    const notes = [];
    assert.deepEqual(await inspect('/optimized-flaky', { onNote: (note) => notes.push(note) }), []);
    assert.deepEqual(notes, []);
    // The optimizer's failed download, the direct check, and the optimizer's second download.
    assert.equal(externalHits.get('/flaky/opt.png'), 3);
  });

  test('an optimizer that fails on its own is still caught', async () => {
    assertCaught(await inspect('/optimized-broken'), /^console error: Failed to load resource.*500/);
  });

  test('an image that remotePatterns does not allow is still caught', async () => {
    assertCaught(await inspect('/optimized-not-allowed'), /^console error: Failed to load resource.*400/);
  });
});

describe('smoke-web-browser arguments', () => {
  test('defaults to the web on 3103, and the panel on 3104', () => {
    assert.deepEqual(parseArgs([]), { app: 'web', port: 3103 });
    assert.deepEqual(parseArgs(['admin']), { app: 'admin', port: 3104 });
  });

  test('takes the app and the port', () => {
    assert.deepEqual(parseArgs(['web', '4000']), { app: 'web', port: 4000 });
    assert.deepEqual(parseArgs(['admin', '4001']), { app: 'admin', port: 4001 });
  });

  test('a number alone is the port of the web', () => {
    assert.deepEqual(parseArgs(['3200']), { app: 'web', port: 3200 });
  });

  test('rejects another app and a bad port', () => {
    assert.match(parseArgs(['client']).error, /expected web or admin/);
    assert.match(parseArgs(['admin', '80']).error, /expected a port/);
    assert.match(parseArgs(['web', 'x']).error, /expected a port/);
    assert.match(parseArgs(['3200', '3201']).error, /expected web or admin/);
  });
});

describe('smoke-web-browser findServers', () => {
  test("finds each app's server.js, also deeper in a worktree, and not inside node_modules", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-servers-'));
    const touch = (rel) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), '');
    };
    touch('a/apps/web/server.js');
    touch('b/.claude/worktrees/x/apps/admin/server.js');
    touch('node_modules/apps/admin/server.js');
    touch('c/apps/web/other.js');
    try {
      assert.deepEqual(findServers(root, 'web'), [path.join(root, 'a/apps/web/server.js')]);
      assert.deepEqual(findServers(root, 'admin'), [path.join(root, 'b/.claude/worktrees/x/apps/admin/server.js')]);
      assert.deepEqual(findServers(path.join(root, 'missing'), 'web'), []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
