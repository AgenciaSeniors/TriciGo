// node scripts/store-screenshots/compose.mjs <client|driver> <screens> <output folder> [--phone=ios|android]
// The pictures of the App Store (1284x2778, on an iPhone) or of Google Play (1080x1920, on an Android).
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import * as sheets from './sheets.mjs';

const [app, screens, out] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const phone = process.argv.find((a) => a.startsWith('--phone='))?.split('=')[1] ?? 'ios';
const SIZE = {
  ios: { width: 1284, height: 2778, top: 158, title: 108, text: 45, phoneTop: 560, below: 104, edge: 22, screen: [430, 932], round: 55 },
  android: { width: 1080, height: 1920, top: 84, title: 84, text: 36, phoneTop: 388, below: 60, edge: 14, screen: [412, 892], round: 38 },
}[phone];
const LOOK = {
  client: { ink: '#1A1512', accent: '#FF4D00', soft: '#5F544C', back: 'radial-gradient(90% 46% at 50% 74%, #FF8A4F 0%, rgba(255,138,79,0) 100%), linear-gradient(180deg, #FFFCF6 0%, #FFF1E6 42%, #FFC9A8 100%)', body: '#141210', rim: '#4A423C', cast: '0 60px 120px rgba(120,45,5,.38)' },
  driver: { ink: '#FFFFFF', accent: '#FF6D38', soft: '#B9C0D4', back: 'radial-gradient(82% 40% at 50% 62%, rgba(255,98,40,.95) 0%, rgba(255,98,40,.72) 52%, rgba(255,98,40,0) 100%), linear-gradient(180deg, #0B1020 0%, #0D1326 50%, #0A0E1C 100%)', body: '#05070D', rim: '#59617A', cast: '0 60px 130px rgba(0,0,0,.6)' },
}[app];

const face = async (family) => (await fetch(`https://fonts.googleapis.com/css2?family=${family}&display=block`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36' } })).text();
const fonts = (await Promise.all(['Montserrat:wght@500;600;800', 'Inter:wght@600', 'Roboto:wght@500'].map(face))).join('\n');

const screenH = SIZE.height - SIZE.phoneTop - SIZE.below - SIZE.edge * 2;
const unit = screenH / SIZE.screen[1];
const screenW = Math.round(SIZE.screen[0] * unit);
const u = (n) => `${(n * unit).toFixed(2)}px`;

const signal = `<svg viewBox="0 0 19 12" style="height:${u(12)}"><rect x="0" y="8" width="3.2" height="4" rx=".9"/><rect x="5" y="5.6" width="3.2" height="6.4" rx=".9"/><rect x="10" y="3" width="3.2" height="9" rx=".9"/><rect x="15" y="0" width="3.2" height="12" rx=".9"/></svg>`;
const wifi = `<svg viewBox="0 0 17 12" style="height:${u(12)}"><path d="M8.5 2.6c2.3 0 4.4.9 6 2.4l1.1-1.2A10.4 10.4 0 0 0 8.5 1 10.4 10.4 0 0 0 1.4 3.8L2.5 5a8.700 8.700 0 0 1 6-2.400Zm0 3.700c1.300 0 2.500.5 3.500 1.300l1.100-1.200a6.900 6.900 0 0 0-9.200 0L5 7.600c1-.8 2.200-1.300 3.500-1.300Zm2.300 2.500a3.500 3.500 0 0 0-4.600 0l2.300 2.500 2.300-2.500Z"/></svg>`;
const battery = `<svg viewBox="0 0 27 13" style="height:${u(13)}"><rect x=".5" y=".5" width="23" height="12" rx="3.600" fill="none" stroke="currentColor" opacity=".4"/><path d="M25 4.500v4c.8-.3 1.400-1.100 1.400-2s-.6-1.700-1.400-2Z" opacity=".45"/><rect x="2" y="2" width="20" height="9" rx="2.300"/></svg>`;

const bar = phone === 'ios'
  ? `<div class="bar" style="top:${u(18.5)};height:${u(24)};padding:0 ${u(29)} 0 ${u(48)};font:600 ${u(17)} Inter"><span>10:24</span><i>${signal}${wifi}${battery}</i></div><div style="position:absolute;z-index:3;left:50%;top:${u(11.5)};width:${u(124)};height:${u(36.5)};margin-left:${u(-62)};border-radius:${u(20)};background:#000"></div>`
  : `<div class="bar" style="top:${u(6)};height:${u(20)};padding:0 ${u(20)} 0 ${u(24)};font:500 ${u(14)} Roboto"><span>10:24</span><i>${wifi}${signal}${battery}</i></div><div style="position:absolute;z-index:3;left:50%;top:${u(7)};width:${u(18)};height:${u(18)};margin-left:${u(-9)};border-radius:50%;background:#000"></div>`;
const pill = phone === 'ios' ? [139, 5, 8] : [108, 4, 8];

const page = (sheet, picture) => `<!doctype html><meta charset="utf-8"><style>${fonts}
*{box-sizing:border-box;margin:0}body{width:${SIZE.width}px;height:${SIZE.height}px;overflow:hidden;position:relative;background:${LOOK.back};text-align:center;font-family:Montserrat;-webkit-font-smoothing:antialiased}
h1{position:absolute;top:${SIZE.top}px;left:0;right:0;font-size:${SIZE.title}px;line-height:1.1;font-weight:800;letter-spacing:-.025em;color:${LOOK.ink}}h1 b{font-weight:800;color:${LOOK.accent};display:block}
p{position:absolute;top:${Math.round(SIZE.top + SIZE.title * 2.2 + SIZE.text * 0.62)}px;left:0;right:0;font-size:${SIZE.text}px;line-height:1.25;font-weight:600;letter-spacing:-.01em;color:${LOOK.soft}}
.phone{position:absolute;top:${SIZE.phoneTop}px;left:50%;width:${screenW + SIZE.edge * 2}px;margin-left:${-(screenW / 2 + SIZE.edge)}px;padding:${SIZE.edge}px;border-radius:${(SIZE.round * unit + SIZE.edge).toFixed(1)}px;background:${LOOK.body};box-shadow:inset 0 0 0 3px ${LOOK.rim},${LOOK.cast}}
.screen{position:relative;width:${screenW}px;height:${screenH}px;border-radius:${u(SIZE.round)};overflow:hidden}.screen>img{display:block;width:100%;height:100%}
.bar{position:absolute;z-index:2;left:0;right:0;display:flex;align-items:center;justify-content:space-between}.bar i{display:flex;align-items:center;gap:${u(6)}}.bar svg{fill:currentColor;display:block}
.pill{position:absolute;z-index:2;left:50%;bottom:${u(pill[2])};width:${u(pill[0])};height:${u(pill[1])};margin-left:${u(-pill[0] / 2)};border-radius:99px;background:currentColor}</style>
<h1>${sheet.title[0]}<b>${sheet.title[1]}</b></h1><p>${sheet.text}</p>
<div class="phone"><div class="screen"><img src="data:image/png;base64,${picture}">${bar}<div class="pill"></div></div></div>`;

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: SIZE.width, height: SIZE.height } });
let wrong = 0;
await Promise.all(sheets[app].map(async (sheet, i) => {
  const tab = await context.newPage();
  await tab.setContent(page(sheet, readFileSync(path.join(screens, `${sheet.scene}.png`)).toString('base64')), { waitUntil: 'load' });
  await tab.evaluate(() => document.fonts.ready);
  // The clock and the bar at the bottom are black or white, as the phone puts them over that screen.
  const problems = await tab.evaluate((margin) => {
    const img = document.querySelector('.screen>img');
    const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const pen = canvas.getContext('2d');
    pen.drawImage(img, 0, 0);
    const light = (x, y, w, h) => { const d = pen.getImageData(x * canvas.width, y * canvas.height, w * canvas.width, h * canvas.height).data; let sum = 0; for (let k = 0; k < d.length; k += 4) sum += d[k] * 0.3 + d[k + 1] * 0.59 + d[k + 2] * 0.11; return sum / (d.length / 4); };
    document.querySelector('.bar').style.color = light(0.05, 0.015, 0.9, 0.015) > 128 ? '#111' : '#fff';
    document.querySelector('.pill').style.color = light(0.35, 0.985, 0.3, 0.01) > 128 ? '#111' : '#fff';
    const found = [];
    for (const node of [document.querySelector('h1').firstChild, document.querySelector('b').firstChild, document.querySelector('p').firstChild]) {
      const range = document.createRange(); range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (box.left < margin || box.right > innerWidth - margin) found.push(`${node.textContent}: ${Math.round(box.left)}-${Math.round(box.right)}`);
    }
    if (document.querySelector('p').getBoundingClientRect().bottom > document.querySelector('.phone').getBoundingClientRect().top - 20) found.push('the text touches the phone');
    return found;
  }, 40);
  if (problems.length) { wrong += 1; console.log(`${sheet.scene}: ${problems.join('; ')}`); }
  await tab.screenshot({ path: path.join(out, `${i + 1}-${sheet.scene}.png`) });
  await tab.close();
}));
await browser.close();
console.log(`${app} ${phone}: ${sheets[app].length} pictures of ${SIZE.width}x${SIZE.height}`);
process.exit(wrong ? 1 : 0);
