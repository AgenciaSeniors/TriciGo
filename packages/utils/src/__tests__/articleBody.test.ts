import { describe, expect, it } from 'vitest';
import { articleLink, parseArticleBody, type ArticleBlock, type ArticleSpan } from '../articleBody';

const say = (spans: ArticleSpan[]) => spans.map((s) => s.text).join('');
/** A block in a line, with <b>, <i> and <a> where the style is. */
const mark = (spans: ArticleSpan[]) => spans.map((s) => {
  let t = s.text;
  if (s.href) t = `<a ${s.href}>${t}</a>`;
  if (s.italic) t = `<i>${t}</i>`;
  return s.bold ? `<b>${t}</b>` : t;
}).join('');
const show = (block: ArticleBlock): string => {
  switch (block.type) {
    case 'heading': return `h${block.level}: ${mark(block.spans)}`;
    case 'list': return block.items.map((i) => `${'  '.repeat(i.depth)}${i.continues ? '…' : i.marker ?? '•'} ${mark(i.spans)}`).join('\n');
    case 'image': return `img: ${block.src} | ${block.alt} | ${block.caption}`;
    case 'table': return block.rows.map((r) => r.map((c) => `${c.label ?? '-'}=${mark(c.spans)}`).join('; ')).join('\n');
    default: return `${block.type}: ${mark(block.spans)}`;
  }
};
const read = (body: string) => parseArticleBody(body).map(show);
const allText = (body: string) => parseArticleBody(body).map((b) =>
  b.type === 'list' ? b.items.map((i) => say(i.spans)).join('\n')
    : b.type === 'table' ? b.rows.flat().map((c) => say(c.spans)).join('\n')
      : b.type === 'image' ? `${b.alt}${b.caption}` : say(b.spans)).join('\n');

describe('plain text and Markdown', () => {
  it('a guide as the published ones are: paragraphs and numbered steps', () => {
    expect(read('Moverte por tu ciudad es fácil.\n\n1. Escribe a dónde vas.\n2. Elige el vehículo: triciclo, moto o auto.\n\n¿Dudas? Escríbenos.')).toEqual([
      'paragraph: Moverte por tu ciudad es fácil.',
      '1. Escribe a dónde vas.\n2. Elige el vehículo: triciclo, moto o auto.',
      'paragraph: ¿Dudas? Escríbenos.',
    ]);
  });

  it('titles, bold, italic, links and lists', () => {
    expect(read('# Uno\n## Dos **ya**\n### Tres ###\nHola **negrita**, *cursiva*, __otra__, _y otra_ y ***las dos***.\n- [Ver](https://tricigo.com/blog "título")\n* dos\n+ tres')).toEqual([
      'h1: Uno', 'h1: Dos <b>ya</b>', 'h2: Tres',
      'paragraph: Hola <b>negrita</b>, <i>cursiva</i>, <b>otra</b>, <i>y otra</i> y <b><i>las dos</i></b>.',
      '• <a https://tricigo.com/blog>Ver</a>\n• dos\n• tres',
    ]);
  });

  it('styles one inside the other', () => {
    expect(read('**a *b* c** y [**d** e](https://x.co/a_(b))')).toEqual(['paragraph: <b>a </b><b><i>b</i></b><b> c</b> y <b><a https://x.co/a_(b)>d</a></b><a https://x.co/a_(b)> e</a>']);
  });

  it('quotes, images, rules and tables', () => {
    expect(read('> Lo primero es **llegar**.\n> > Ana\n\n---\n![La moto](https://x.co/m.jpg)\n\n| Viaje | Precio |\n|---|:-:|\n| Moto | **580** |\n| Auto | 1,450 |\nFin')).toEqual([
      'quote: Lo primero es <b>llegar</b>.\nAna',
      'img: https://x.co/m.jpg | La moto | ',
      'Viaje=Moto; Precio=<b>580</b>\nViaje=Auto; Precio=1,450',
      'paragraph: Fin',
    ]);
  });

  it('a web address is a link without the dot after it; an e-mail is text', () => {
    expect(read('Mira https://tricigo.com/a_b. O escribe a soporte_ya@tricigo.com')).toEqual([
      'paragraph: Mira <a https://tricigo.com/a_b>https://tricigo.com/a_b</a>. O escribe a soporte_ya@tricigo.com']);
  });

  it.each([
    ['**sin cerrar', 'sin cerrar'], ['##', ''], ['a ~~viejo~~ b', 'a viejo b'], ['`código` y ```más```', 'código y más'], ['```\nuno\n```', 'uno'],
    ['##Pegado', 'Pegado'], ['*****', ''], ['**  **', ''], ['1\\. Uno \\* dos', '1. Uno * dos'], ['- [x] hecho', 'hecho'], ['[roto](', '[roto]('],
  ])('%j leaves no sign: %j', (body, text) => { expect(allText(body)).toBe(text); });

  it.each(['5 * 3 = 15', 'Precio*', '*Sujeto a cambios', '#TriciGo en La Habana', 'mi_variable_larga', 'Edad < 18 y > 5', 'Hola <tu nombre>', 'A & B', '2 - 3'])(
    'keeps what is not a sign: %s', (body) => { expect(allText(body)).toBe(body); });
});

describe('HTML', () => {
  it('titles, paragraphs, styles, links and entities', () => {
    expect(read('<h2>C&oacute;mo   pedir</h2>\n<p>Hola\n  <strong>negrita</strong>, <em>cursiva</em> &amp; <a class="x" href="https://tricigo.com/book?a=1&amp;b=2">aquí</a>.<br>Otra</p>\n<h3>Sub</h3>')).toEqual([
      'h1: Cómo pedir',
      'paragraph: Hola <b>negrita</b>, <i>cursiva</i> & <a https://tricigo.com/book?a=1&b=2>aquí</a>.\nOtra',
      'h2: Sub',
    ]);
  });

  it('lists, one inside the other, with their numbers', () => {
    expect(read('<ol start="3"><li><p>Tres</p><p>sigue</p></li><li>Cuatro<ul><li>a</li><li>b</li></ul></li><li>Cinco</li></ol><ul><li>x</li></ul>')).toEqual([
      '3. Tres\nsigue\n4. Cuatro\n  • a\n  • b\n5. Cinco', '• x']);
  });

  // Codex, #2079: the text went to the last item of the list inside.
  it('text after a list inside an item is still of that item', () => {
    expect(read('<ul><li>A<ul><li>B</li></ul>C</li><li>D</li></ul>')).toEqual(['• A\n  • B\n… C\n• D']);
    expect(read('<ol><li>A<ul><li>B<ul><li>b</li></ul><p>B2</p><p>B3</p></li></ul>C <b>y</b></li><li>D</li></ol>')).toEqual([
      '1. A\n  • B\n    • b\n  … B2\nB3\n… C <b>y</b>\n2. D']);
    // The item had no text of its own yet: what follows takes its marker.
    expect(read('<ol><li><ul><li>B</li></ul>C</li></ol>')).toEqual(['  • B\n1. C']);
    expect(parseArticleBody('<ol><li>A<ul><li>B</li></ul>C</li></ol>')).toMatchObject([
      { items: [{ marker: '1.', depth: 0 }, { marker: null, depth: 1 }, { marker: '1.', depth: 0, continues: true }] }]);
  });

  it('a quote of two paragraphs, a figure with its caption and a table', () => {
    expect(read('<blockquote><p>Uno</p><p>Dos</p></blockquote><figure><img src="https://x.co/a.png" alt="Triciclo"><figcaption>En <b>Playa</b></figcaption></figure>'
      + '<table><thead><tr><th>Viaje</th><th>Precio</th></tr></thead><tbody><tr><td>Moto</td><td>580<br>CUP</td></tr></tbody></table>')).toEqual([
      'quote: Uno\nDos', 'img: https://x.co/a.png | Triciclo | En Playa', 'Viaje=Moto; Precio=580\nCUP']);
  });

  it('Markdown among the tags', () => {
    expect(read('## Título\n\nHola **uno** <strong>dos</strong>\n- a\n<p>Y **tres**</p>')).toEqual([
      'h1: Título', 'paragraph: Hola <b>uno</b> <b>dos</b>', '• a', 'paragraph: Y <b>tres</b>']);
  });

  it('a table with only a header shows it as its content', () => {
    expect(read('<table><tr><th>Precio</th><th>580 CUP</th></tr></table>')).toEqual(['-=Precio; -=580 CUP']);
    expect(read('| Precio | **580** |\n|---|---|')).toEqual(['-=Precio; -=<b>580</b>']);
    expect(read('<table><tr><th>Precio</th></tr><tr><td> </td></tr></table>')).toEqual(['-=Precio']);
    expect(read('<table><tr><th></th></tr></table>')).toEqual([]);
  });

  it('an empty cell keeps its place, so each value stays under its column', () => {
    expect(read('<table><tr><th>Viaje</th><th>Precio</th></tr><tr><td></td><td>580</td></tr><tr><td></td><td></td></tr></table>')).toEqual(['Viaje=; Precio=580']);
    expect(read('| Viaje | Precio | Nota |\n|---|---|---|\n| | 580 | |\n| Auto | | de día |')).toEqual(['Viaje=; Precio=580; Nota=\nViaje=Auto; Precio=; Nota=de día']);
  });

  it('a table with a caption and without closing tags loses no words', () => {
    expect(read('<table><caption>Tarifas</caption><tr><th>Viaje<th>Precio<tr><td>Moto<td>580<tr><td>Auto<td>1450')).toEqual([
      'paragraph: Tarifas', 'Viaje=Moto; Precio=580\nViaje=Auto; Precio=1450']);
  });

  it('badly closed tags lose no words', () => {
    expect(allText('<p>uno<p>dos <b>tres</p><li>cuatro<div>cinco</div></ul><td>seis')).toBe('uno\ndos tres\ncuatro\ncinco\nseis');
  });
});

describe('nothing of a body can run or shows its code', () => {
  it.each([
    '<script>alert(1)</script>Hola', '<style>p{}</style>Hola', '<iframe src="https://x.co"></iframe>Hola', '<!-- nota -->Hola',
    '<p onclick="alert(1)">Hola</p>', '<svg onload=alert(1)><text>no</text></svg>Hola', '<img src=x onerror=alert(1)>Hola', '<ScRiPt >x</sCrIpT >Hola',
  ])('%s', (body) => { expect(allText(body)).toBe('Hola'); });

  it.each(['javascript:alert(1)', 'http://x.co', 'data:text/html,x', 'tricigo://auth/callback', 'mailto:a@b.co', 'tel:+53', '//x.co', '/\\x.co', 'file:///etc',
    'https://tricigo.com/#access_token=a', '/book#refresh_token=a', ' ', undefined,
    '/book?service=%', '/(tabs)?service=%zz', '/profile/blog?p=100%', '/blog/%E0%A4%A', 'https://tricigo.com/book?service=%'])('%s is not a link', (href) => {
    expect(articleLink(href)).toBeNull();
    expect(articleLink(href, true)).toBeNull();
  });

  it('only https images, and those of the site', () => {
    expect(read('<img src="http://x.co/a.png" alt="Mapa"><img src="data:image/png;base64,AA" alt=""><img src="/images/a.png">')).toEqual([
      'paragraph: Mapa', 'img: https://tricigo.com/images/a.png |  | ']);
  });

  it('a body made to be slow is read at once', () => {
    const start = Date.now();
    for (const piece of ['*a ', '**a ', '__a ', '<a ', '<script', '<!doctype ', '**', '[', '![', '<a "', '<div ', '> ', '| a ', '_a', '`', '~~', '<ul><li>', '&', '(', '[a](', '- ', '<!--', '\\']) parseArticleBody(piece.repeat(20_000));
    expect(Date.now() - start).toBeLessThan(4000);
  });
});

// Codex, #2079: each paragraph went again over all the ones before it, 4.2 s with 4,000 of them. Counted in steps,
// not in time: twice the paragraphs has to be twice the work.
describe('a long quote or item is read once', () => {
  /** How many things are added to a list of the reader. */
  function steps(body: string): number {
    const push = Array.prototype.push;
    let count = 0;
    Array.prototype.push = function counted(this: unknown[], ...items: unknown[]) { count += items.length; return push.apply(this, items); };
    try { parseArticleBody(body); } finally { Array.prototype.push = push; }
    return count;
  }
  const paragraphs = (n: number) => '<p><b>Hola</b> mundo</p>'.repeat(n);
  it.each([
    ['a quote', (n: number) => `<blockquote>${paragraphs(n)}</blockquote>`],
    ['an item', (n: number) => `<ul><li>${paragraphs(n)}</li></ul>`],
    ['an item after a list inside it', (n: number) => `<ul><li>A<ul><li>B</li></ul>${paragraphs(n)}</li></ul>`],
  ])('%s', (_name, body) => {
    expect(allText(body(300)).match(/Hola mundo/g)).toHaveLength(300);
    expect(steps(body(600)) / steps(body(300))).toBeLessThan(2.1);
  });
});

describe('articleLink', () => {
  it.each([
    ['https://tricigo.com/blog/x', { kind: 'web', url: 'https://tricigo.com/blog/x' }, { kind: 'web', url: 'https://tricigo.com/blog/x' }],
    ['/blog/x', { kind: 'web', url: 'https://tricigo.com/blog/x' }, { kind: 'web', url: 'https://tricigo.com/blog/x' }],
    ['/book', { kind: 'web', url: 'https://tricigo.com/book' }, { kind: 'app', path: '/(tabs)' }],
    ['/(tabs)/wallet', { kind: 'web', url: 'https://tricigo.com/wallet' }, { kind: 'app', path: '/(tabs)/wallet' }],
    ['/support', { kind: 'web', url: 'https://tricigo.com/support' }, { kind: 'app', path: '/support' }],
  ])('%s', (href, driver, rider) => {
    expect(articleLink(href)).toEqual(driver);
    expect(articleLink(href, true)).toEqual(rider);
  });
});
