// node scripts/store-screenshots/shoot.mjs <client|driver> <built app> <output folder> [--phone=ios|android] [--only=home,trip] [--show]
// The screens of an app with the invented data of server.mjs, at the size of a phone.
import http from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { NOW, world } from './server.mjs';
import * as scenes from './scenes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (name, otherwise) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? otherwise;
const [app, built, out] = args;
const phone = flag('phone', 'ios');
const PHONES = {
  // Where the apps ask for a font they do not ship: Inter stands for San Francisco, Roboto is Android's own.
  ios: { width: 430, height: 932, insets: { top: 59, bottom: 34 }, font: 'Inter' },
  android: { width: 412, height: 892, insets: { top: 32, bottom: 20 }, font: 'Roboto' },
}[phone];
mkdirSync(out, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf', '.webp': 'image/webp', '.json': 'application/json', '.ico': 'image/x-icon' };
const site = http.createServer((req, res) => {
  const file = path.join(built, decodeURIComponent(req.url.split('?')[0]));
  const found = existsSync(file) && statSync(file).isFile() ? file : path.join(built, 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(found)] ?? 'application/octet-stream' });
  // Built in development mode (see build.mjs), shown as a released app.
  res.end(found.endsWith('.js') ? readFileSync(found, 'utf8').replace('__DEV__=true', '__DEV__=false') : readFileSync(found));
});
await new Promise((ready) => site.listen(0, ready));
const origin = `http://localhost:${site.address().port}`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*' };
const css = await (await fetch(`https://fonts.googleapis.com/css2?family=${PHONES.font}:wght@400;500;600;700;800&display=block`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36' } })).text();
const FACES = ['Inter', 'Inter_400Regular', 'Inter_500Medium', 'Inter_600SemiBold', 'Inter_700Bold', 'Montserrat', 'Segoe UI', 'System'].map((f) => css.replaceAll(`'${PHONES.font}'`, `'${f}'`)).join('\n');

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist'] });

async function shoot(name, scene) {
  const { me, tables, rpcs } = world(app, scene.world);
  const asked = [];
  const context = await browser.newContext({
    viewport: { width: PHONES.width, height: PHONES.height }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    locale: 'es', timezoneId: 'America/Santo_Domingo', geolocation: scene.at, permissions: ['geolocation'], colorScheme: scene.dark ? 'dark' : 'light',
  });
  const user = { id: me.id, aud: 'authenticated', role: 'authenticated', phone: (me.phone ?? '').slice(1), email: '', app_metadata: { provider: 'phone' }, user_metadata: {}, created_at: new Date(0).toISOString() };
  const seconds = Math.floor(NOW / 1000);
  const session = { access_token: `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: me.id, role: 'authenticated', aud: 'authenticated', session_id: 's', iat: seconds, exp: seconds + 36000 })}.x`, refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: seconds + 36000, user };
  await context.addInitScript((start) => {
    // A GPS that can be driven, with a heading: the browser's own has none.
    let coords = { ...start, accuracy: 8, altitude: null, altitudeAccuracy: null, heading: null, speed: 0 };
    const watching = new Map();
    let watches = 0;
    const fix = () => ({ coords: { ...coords }, timestamp: Date.now() });
    const gps = {
      getCurrentPosition: (ok) => setTimeout(() => ok(fix()), 20),
      watchPosition: (ok) => { watches += 1; watching.set(watches, ok); setTimeout(() => ok(fix()), 20); return watches; },
      clearWatch: (id) => { watching.delete(id); },
    };
    Object.defineProperty(navigator, 'geolocation', { configurable: true, get: () => gps });
    window.captureGoTo = (next) => { coords = { ...coords, ...next }; for (const tell of watching.values()) tell(fix()); };
  }, scene.at);
  await context.addInitScript(([s, kept]) => {
    // What a development build calls and only sets up while __DEV__ is true.
    window.$RefreshReg$ = () => {};
    window.$RefreshSig$ = () => (type) => type;
    localStorage.setItem('sb-tricigo-auth', JSON.stringify(s));
    for (const [k, v] of Object.entries(kept)) localStorage.setItem(k, v);
  }, [session, { '@tricigo/onboarding_completed': 'true', '@tricigo/first_opening_seen': '1', ...scene.kept }]);

  await context.route('http://localhost:8490/**', async (route) => {
    const req = route.request();
    const url = decodeURIComponent(req.url()).replace('http://localhost:8490', '');
    const send = (body, status = 200) => route.fulfill({ status, headers: { ...cors, Date: new Date(NOW).toUTCString() }, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.startsWith('/announcement.webp')) return route.fulfill({ headers: cors, contentType: 'image/webp', path: path.join(here, '../../apps/web/public/images/announcements/mensajeria-ilustracion.webp') });
    asked.push(`${req.method()} ${url.slice(0, 200)}`);
    if (url.startsWith('/auth/v1/')) return send(user);
    if (url.startsWith('/rest/v1/rpc/')) {
      const fn = url.slice(13).split('?')[0];
      if (fn in rpcs) {
        const answer = typeof rpcs[fn] === 'function' ? rpcs[fn](req.postDataJSON() ?? {}) : rpcs[fn];
        return send((req.headers().accept ?? '').includes('vnd.pgrst.object') && Array.isArray(answer) ? answer[0] ?? null : answer);
      }
      asked.push(`  (no answer for ${fn})`);
      return send(null);
    }
    if (url.startsWith('/rest/v1/')) {
      const [table, query = ''] = url.slice(9).split('?');
      if (!(table in tables)) asked.push(`  (no rows for ${table})`);
      let rows = typeof tables[table] === 'function' ? tables[table](query) : tables[table] ?? [];
      for (const [, column, value] of query.matchAll(/(?:^|&)(slug|key|account_type|service_type)=eq\.([^&]+)/g)) rows = rows.filter((r) => r[column] === undefined || String(r[column]) === value);
      const person = table === 'users' && /(?:^|&)id=eq\.([\w-]+)/.exec(query)?.[1];
      if (person) rows = rows.filter((r) => r.id === person);
      if ((req.headers().accept ?? '').includes('vnd.pgrst.object')) return rows.length ? send(rows[0]) : send({ code: 'PGRST116', details: '0 rows', hint: null, message: 'no rows' }, 406);
      return send(rows);
    }
    return send({});
  });
  await context.route(/wttr\.in|open-meteo/, (r) => r.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ current_condition: [{ temp_C: '28', weatherCode: '113' }], nearest_area: [{ areaName: [{ value: 'La Habana' }] }], current: { temperature_2m: 28, weather_code: 0 } }) }));
  await context.routeWebSocket(/localhost:8490/, () => {});

  const page = await context.newPage();
  const said = [];
  page.on('pageerror', (e) => said.push(`ERR ${e.message.slice(0, 300)}`));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) || m.text().startsWith('[')) said.push(m.text().slice(0, 700)); });
  await page.clock.install({ time: NOW }); // it goes on from there
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: PHONES.insets.top, bottom: PHONES.insets.bottom, left: 0, right: 0 } }).catch((e) => said.push(`insets: ${e.message}`));
  await page.goto(origin + (scene.path ?? '/'), { waitUntil: 'domcontentloaded' });
  await page.addStyleTag({ content: `${FACES}\n[role=tablist] a{padding:0!important}[role=tablist] a *{flex-shrink:0!important}#error-toast,[class*=mapboxgl-ctrl]{display:none!important}*{scrollbar-width:none!important;caret-color:transparent!important}` });
  let failed;
  try { await scene.go(page); } catch (error) { failed = error; }
  await page.evaluate(async () => { document.activeElement?.blur(); await document.fonts.ready; });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  if (failed || process.argv.includes('--show')) {
    console.log(`--- ${name}${failed ? ` FAILED: ${failed.message.split('\n')[0]}` : ''} at ${page.url()}`);
    console.log((await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ').slice(0, 900));
    console.log([...new Set(said)].slice(0, 14).join('\n'));
    console.log(said.filter((t) => t.startsWith('[map]')).join('\n'));
    console.log([...new Set(asked.filter((a) => a.startsWith('  (')))].join('\n'));
  } else console.log(`${name} ok`);
  await context.close();
  return !failed;
}

const only = flag('only')?.split(',');
const wanted = Object.entries(scenes[app]).filter(([name]) => !only || only.includes(name));
const results = [];
for (let i = 0; i < wanted.length; i += 3) results.push(...await Promise.all(wanted.slice(i, i + 3).map(([name, scene]) => shoot(name, scene))));
await browser.close();
site.close();
process.exit(results.every(Boolean) ? 0 : 1);
