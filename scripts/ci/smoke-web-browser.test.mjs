// Tests the checks of smoke-web-browser.mjs on fixed pages served from memory, without a Next
// build: a clean page passes, and each kind of breakage the smoke must catch is caught. Also its
// arguments and how it finds the standalone server of each app. Needs the
// Chromium headless shell (`pnpm exec playwright install --only-shell chromium`).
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
import { findServers, inspectPage, parseArgs } from './smoke-web-browser.mjs';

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
};

let server;
let base;
let browser;

before(async () => {
  server = http.createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/status-500') {
      res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' }).end(doc('<h1>500</h1>'));
    } else if (PAGES[path]) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGES[path]);
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await new Promise((resolve) => server?.close(resolve));
});

const inspect = (path, options = {}) =>
  inspectPage(browser, base + path, { suspenseTimeoutMs: 600, settleMs: 500, ...options });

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
