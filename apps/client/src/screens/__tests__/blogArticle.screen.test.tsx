import { act } from 'react';
import { Linking } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flush, getByText, press, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { router } from '@tricigo/screen-test/expo-router';
import BlogScreen from '../../../app/profile/blog';

// Marketing writes the posts by hand, in plain text with Markdown signs or in HTML, and the app showed the
// signs and the tags. Both of these say the same.
const MARKDOWN = `Moverte por tu ciudad nunca fue tan **fácil**.

## Pasos
1. Escribe a dónde vas.
2. Elige el vehículo.

> Llega *tranquilo*.

- [Guía](https://tricigo.com/blog/guia)
- [Billetera](/(tabs)/wallet)
- [Malo](javascript:alert)

![Un triciclo](https://tricigo.com/images/t.png)`;
const HTML = `<p>Moverte por tu ciudad nunca fue tan <strong>f&aacute;cil</strong>.</p>
<h2>Pasos</h2><ol><li>Escribe a dónde vas.</li><li>Elige el vehículo.</li></ol>
<blockquote><p>Llega <em>tranquilo</em>.</p></blockquote>
<ul><li><a href="https://tricigo.com/blog/guia">Guía</a></li><li><a href="/(tabs)/wallet">Billetera</a></li><li><a href="javascript:alert(1)">Malo</a></li></ul>
<img src="https://tricigo.com/images/t.png" alt="Un triciclo"><script>alert(1)</script>`;

const open = vi.fn(async () => true);
beforeEach(() => { open.mockClear(); vi.spyOn(Linking, 'openURL').mockImplementation(open as never); });
afterEach(() => { vi.restoreAllMocks(); });

async function read(body: string) {
  installFakeSupabase().onPath('/rest/v1/blog_posts', () => json([{
    id: 'p', is_published: true, published_at: '2026-12-11T14:00:00Z', title_es: 'Tu primer viaje', excerpt_es: 'Resumen', body_es: body,
    title_en: '', excerpt_en: '', body_en: '',
  }]));
  await renderScreen(BlogScreen);
  await flush();
  await press(getByText('Tu primer viaje'));
}
const link = (name: string) => Array.from(document.querySelectorAll<HTMLElement>('[role="link"], a')).find((el) => el.textContent === name);

it.each([['Markdown', MARKDOWN], ['HTML', HTML]])('an article in %s reads with its format and without a sign of it', async (_kind, body) => {
  await read(body);
  const text = document.body.textContent!;
  for (const said of ['Moverte por tu ciudad nunca fue tan fácil.', 'Pasos', 'Escribe a dónde vas.', '2.', 'Llega tranquilo.', 'Guía', 'Malo']) expect(text).toContain(said);
  expect(text).not.toMatch(/\*\*|##|\]\(|<|&aacute;|alert|^>/);

  const headings = Array.from(document.querySelectorAll('[role="heading"], h1, h2'), (el) => el.textContent);
  expect(headings).toEqual(expect.arrayContaining(['Tu primer viaje', 'Pasos']));
  expect(getComputedStyle(getByText('fácil')).fontWeight).toBe('700');
  expect(getComputedStyle(getByText('tranquilo')).fontStyle).toBe('italic');
  expect(document.querySelector('[aria-label="Un triciclo"]')).not.toBeNull();
  // Nothing that scales with the text has a height of its own.
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[role="link"], [role="heading"]'))) expect(el.style.height).toBe('');
});

it.each([['Markdown', MARKDOWN], ['HTML', HTML]])('%s: a link opens where it is allowed to, and the rest is text', async (_kind, body) => {
  await read(body);
  expect(link('Malo')).toBeUndefined();
  await press(link('Guía')!);
  expect(open.mock.calls).toEqual([['https://tricigo.com/blog/guia']]);
  await press(link('Billetera')!);
  await act(async () => {});
  // One of ours opens inside the app, with the article closed.
  expect(router.push).toHaveBeenCalledWith('/(tabs)/wallet');
  expect(open).toHaveBeenCalledTimes(1);
});

// Codex, #2079: a «%» that cannot be decoded threw while the article was being drawn.
it.each([
  ['Markdown', '[Reservar](/book?service=%) y **sigue** el texto.'],
  ['HTML', '<p><a href="/book?service=%">Reservar</a> y <strong>sigue</strong> el texto.</p>'],
])('%s: a link that is badly written is text, and the article still opens', async (_kind, body) => {
  await read(body);
  expect(document.body.textContent).toContain('Reservar y sigue el texto.');
  expect(link('Reservar')).toBeUndefined();
});

it('a table: a header alone is shown, and a value keeps the name of its column after an empty cell', async () => {
  await read('<table><tr><th>Horario</th><th>24 horas</th></tr></table>'
    + '<table><tr><th>Viaje</th><th>Precio</th></tr><tr><td></td><td>580 CUP</td></tr></table>');
  expect(document.body.textContent).toContain('Horario24 horas');
  expect(document.body.textContent).toContain('Precio: 580 CUP');
  expect(document.body.textContent).not.toContain('Viaje');
});

// Codex, #2079: «Precio (CUP)» over 580 was read as a bare «580».
it.each([
  ['Markdown', '| Precio (CUP) |\n|---|\n| 580 |', ['Precio (CUP): 580']],
  ['HTML', '<table><tr><th>Antes</th><th>Ahora</th></tr><tr><td>500</td><td>600</td></tr></table>', ['Antes: 500', 'Ahora: 600']],
])('%s: every value of a table has the name of its column, the first one too', async (_kind, body, said) => {
  await read(body);
  for (const cell of said) expect(document.body.textContent).toContain(cell);
});

it('text after a list inside an item keeps the room of its marker, and the marker is not read twice', async () => {
  await read('<ol><li>Pide<ul><li>Moto</li></ul>y espera</li></ol>');
  const markers = Array.from(document.querySelectorAll<HTMLElement>('*')).filter((el) => !el.children.length && el.textContent === '1.');
  expect(markers.map((el) => [el.style.opacity || getComputedStyle(el).opacity, el.getAttribute('aria-hidden')])).toEqual([['1', null], ['0', 'true']]);
  expect(document.body.textContent).toMatch(/Pide.*Moto.*y espera/);
});
