// A blog post's body for the two apps, as blocks of plain text (headings, lists, quotes, images, tables).
//
// Marketing writes blog_posts.body_es and body_en by hand, and the table has both kinds: plain text with
// Markdown signs, and HTML. The apps showed either one as it is written, with its "**", "##" and tags.
// This reads both, also mixed, into the same blocks. Every word comes out as text and never as markup, so
// nothing in a body can run: what is not known loses its signs and keeps its words. A script, a style or
// a frame goes with its content.
//
// What is a title or a list in plain text is decided by textBlocks.ts, the same rules as the web page.
import { announcementCtaWebHref, isWellEncoded, resolveAnnouncementCta } from './announcementCta';
import { decodeEntities, parseTextBlocks } from './textBlocks';

/** A stretch of text of one style. A "\n" inside it is a line break. */
export interface ArticleSpan {
  text: string;
  bold?: true;
  italic?: true;
  /** As written: articleLink decides whether and where it goes. */
  href?: string;
}

export interface ArticleListItem {
  /** «3.» as written, or null for a bullet. */
  marker: string | null;
  /** 0 for the outer list. */
  depth: number;
  spans: ArticleSpan[];
  /** The rest of the item of this depth, after a list inside it: its marker is already drawn above. */
  continues?: true;
}

/** One cell under the name of its column, if the table has a header. An empty one keeps its place, without spans. */
export interface ArticleCell {
  label: string | null;
  spans: ArticleSpan[];
}

export type ArticleBlock =
  | { type: 'heading'; level: 1 | 2; spans: ArticleSpan[] }
  | { type: 'paragraph'; spans: ArticleSpan[] }
  | { type: 'quote'; spans: ArticleSpan[] }
  | { type: 'list'; items: ArticleListItem[] }
  | { type: 'image'; src: string; alt: string; caption: string }
  | { type: 'table'; rows: ArticleCell[][] };

// ---------------------------------------------------------------------------------------------
// Inside a line. A tag becomes one of these private characters, so a Markdown sign and a tag are never
// mistaken for each other; none of them survives in the text.
const BOLD_ON = '\uE000';
const BOLD_OFF = '\uE001';
const ITALIC_ON = '\uE002';
const ITALIC_OFF = '\uE003';
const LINK_ON = '\uE004';
const LINK_HREF_END = '\uE005';
const LINK_OFF = '\uE006';
const PRIVATE = /[\uE000-\uE006]/g;

type Style = Omit<ArticleSpan, 'text'>;

const LINK = /\[((?:[^[\]]|\[[^[\]]*\])+)\]\(\s*<?((?:[^()\s<>]|\([^()\s]*\))+)>?(?:\s+["'][^"']*["'])?\s*\)/y;
const IMAGE = /!\[([^\]]{0,1000})\]\(\s*<?((?:[^()\s<>]|\([^()\s]*\))+)>?(?:\s+["'][^"']*["'])?\s*\)/y;
const ADDRESS = /https?:\/\/[^\s<>()\uE000-\uE006]+/iy;
const WORD = /[\p{L}\p{N}]/u;

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

function runLength(text: string, at: number): number {
  let n = 1;
  while (text[at + n] === text[at]) n++;
  return n;
}

/** Where the `count` signs that open at `from` are closed, or -1. */
function closing(text: string, from: number, sign: string, count: number): number {
  for (let j = from; j < text.length; j++) {
    if (text[j] === '\\') { j++; continue; }
    if (text[j] !== sign) continue;
    const run = runLength(text, j);
    const after = text[j + run] ?? ' ';
    const closes = j > from && !/\s/.test(text[j - 1]!) && !(sign === '_' && WORD.test(after));
    if (closes && (count === 1 ? run !== 2 : run >= count)) return j + run - count;
    j += run - 1;
  }
  return -1;
}

/** Bold, italic, links and web addresses of a line; the signs that mean nothing are left out. */
function spansOf(text: string, style: Style = {}): ArticleSpan[] {
  const out: ArticleSpan[] = [];
  let now: Style = style;
  let plain = '';
  /** Signs already known to have no closing from here on: looking again for each one would take ages in a long text. */
  const open = new Set<string>();
  const flush = () => {
    if (plain) out.push({ text: plain, ...now });
    plain = '';
  };
  const restyle = (next: Style) => { flush(); now = next; };
  const inner = (part: string, extra: Style) => { flush(); out.push(...spansOf(part, { ...now, ...extra })); };

  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    if (c === BOLD_ON) { restyle({ ...now, bold: true }); i++; continue; }
    if (c === ITALIC_ON) { restyle({ ...now, italic: true }); i++; continue; }
    if (c === BOLD_OFF) { const { bold: _b, ...rest } = now; restyle(style.bold ? now : rest); i++; continue; }
    if (c === ITALIC_OFF) { const { italic: _i, ...rest } = now; restyle(style.italic ? now : rest); i++; continue; }
    if (c === LINK_ON) {
      const end = text.indexOf(LINK_HREF_END, i);
      if (end > 0) restyle({ ...now, href: text.slice(i + 1, end) });
      i = end > 0 ? end + 1 : i + 1;
      continue;
    }
    if (c === LINK_OFF) { const { href: _h, ...rest } = now; restyle(rest); i++; continue; }
    if (c === LINK_HREF_END) { i++; continue; }

    if (c === '\\' && /[\\`*_{}[\]()#+\-.!>~|]/.test(text[i + 1] ?? '')) { plain += text[i + 1]; i += 2; continue; }
    if (c === '`') {
      const run = runLength(text, i);
      const end = text.indexOf('`'.repeat(run), i + run);
      if (end > 0) { plain += text.slice(i + run, end); i = end + run; } else i += run;
      continue;
    }
    if (c === '!' && text[i + 1] === '[') {
      const image = matchAt(IMAGE, text, i);
      if (image) { plain += image[1]; i += image[0].length; continue; }
    }
    if (c === '[' && !now.href) {
      const link = matchAt(LINK, text, i);
      if (link) { inner(link[1]!, { href: link[2]! }); i += link[0].length; continue; }
    }
    if (c === '~' && text[i + 1] === '~') {
      const end = text.indexOf('~~', i + 2);
      if (end > 0) inner(text.slice(i + 2, end), {});
      i = end > 0 ? end + 2 : i + runLength(text, i);
      continue;
    }
    if (c === '*' || c === '_') {
      const run = runLength(text, i);
      const insideWord = c === '_' && WORD.test(text[i - 1] ?? ' ');
      if (run <= 3 && !insideWord && /\S/.test(text[i + run] ?? ' ')) {
        const end = open.has(c + run) ? -1 : closing(text, i + run, c, run);
        if (end < 0) open.add(c + run);
        else {
          inner(text.slice(i + run, end), { ...(run >= 2 ? { bold: true as const } : {}), ...(run !== 2 ? { italic: true as const } : {}) });
          i = end + run;
          continue;
        }
      }
      // One alone is part of the text («Precio*», «5 * 3», «mi_correo»); two or more only draw.
      if (run === 1 || insideWord) plain += text.slice(i, i + run);
      i += run;
      continue;
    }
    if ((c === 'h' || c === 'H') && !now.href && !WORD.test(text[i - 1] ?? ' ')) {
      const address = matchAt(ADDRESS, text, i);
      if (address) {
        // A dot, a comma or a sign right after an address ends the sentence, not the address.
        const url = address[0].replace(/[.,;:!?*_"'»”]+$/, '');
        flush();
        out.push({ text: url, ...now, href: url });
        i += url.length;
        continue;
      }
    }
    plain += c;
    i++;
  }
  flush();
  return out;
}

/** Adds spans at the end, one per style. It looks only at the last one there, never at the rest. */
function append(to: ArticleSpan[], more: ArticleSpan[]): void {
  for (const span of more) {
    const last = to[to.length - 1];
    if (last && last.bold === span.bold && last.italic === span.italic && last.href === span.href) last.text += span.text;
    else to.push({ ...span });
  }
}

/** Another paragraph of the same quote or item. Both are tidy, so only the seam changes. */
const addLine = (to: ArticleSpan[], spans: ArticleSpan[]): void => append(to, [{ text: '\n' }, ...spans]);

/** Without the spaces at the ends, and one span per style. */
function tidy(spans: ArticleSpan[]): ArticleSpan[] {
  const out: ArticleSpan[] = [];
  append(out, spans);
  while (out.length) {
    out[0]!.text = out[0]!.text.trimStart();
    if (out[0]!.text) break;
    out.shift();
  }
  while (out.length) {
    const last = out[out.length - 1]!;
    last.text = last.text.trimEnd();
    if (last.text) break;
    out.pop();
  }
  return out;
}

const inline = (text: string): ArticleSpan[] => tidy(spansOf(text));
const words = (text: string): string => inline(text).map((s) => s.text).join('').replace(/\s+/g, ' ');

// ---------------------------------------------------------------------------------------------
// Plain text, with or without Markdown.
const HEADING = /^\s{0,3}(#{1,6})(\s*)(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_=~])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const FENCE = /^\s*(?:```|~~~)[\w-]*\s*$/;
const LIST_ITEM = /^\s*(?:[-*•+]|\d{1,3}[.)])\s+\S/;
const ALONE_IMAGE = /^\s*(?:\[\s*)?!\[([^\]]*)\]\(\s*<?((?:[^()\s<>]|\([^()\s]*\))+)>?(?:\s+["'][^"']*["'])?\s*\)(?:\s*\]\([^)]*\))?\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

function tableOf(header: string[], body: string[][]): ArticleBlock | null {
  const labels = header.map(words);
  const rows = body
    .map((row) => row.map((cell, i): ArticleCell => ({ label: labels[i] || null, spans: inline(cell) })))
    .filter((row) => row.some((cell) => cell.spans.length));
  if (rows.length) return { type: 'table', rows };
  // A header with nothing under it names no column: it is the content.
  return labels.some(Boolean) ? { type: 'table', rows: [header.map((cell) => ({ label: null, spans: inline(cell) }))] } : null;
}

const cellsOf = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());

function plainBlocks(text: string): ArticleBlock[] {
  const out: ArticleBlock[] = [];
  let kept: string[] = [];
  const flush = () => {
    for (const block of parseTextBlocks(kept.join('\n'))) {
      if (block.type === 'list') {
        const items = block.items
          .map((item, i) => ({ marker: block.ordered ? `${block.numbers[i]}.` : null, depth: 0, spans: inline(item.replace(/^\[[ xX]\]\s+/, '')) }))
          .filter((item) => item.spans.length);
        if (items.length) out.push({ type: 'list', items });
        continue;
      }
      const spans = inline(block.type === 'heading' ? block.text : block.lines.join('\n'));
      if (spans.length) out.push(block.type === 'heading' ? { type: 'heading', level: 1, spans } : { type: 'paragraph', spans });
    }
    kept = [];
  };

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const heading = HEADING.exec(line);
    // «##Título» is a title without its space; «#TriciGo» is a hashtag.
    if (heading && (heading[2] || heading[1]!.length > 1 || !heading[3])) {
      flush();
      const spans = inline(heading[3]!);
      if (spans.length) out.push({ type: 'heading', level: heading[1]!.length <= 2 ? 1 : 2, spans });
      continue;
    }
    if (FENCE.test(line)) { flush(); continue; }
    if (RULE.test(line)) { flush(); continue; }
    if (QUOTE.test(line)) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!); i++) {
        let said = lines[i]!;
        while (QUOTE.test(said)) said = said.replace(QUOTE, '');
        quoted.push(said.replace(/^\s*#{1,6}\s+/, ''));
      }
      i--;
      const spans = inline(quoted.join('\n').replace(/\n{2,}/g, '\n'));
      if (spans.length) out.push({ type: 'quote', spans });
      continue;
    }
    const image = ALONE_IMAGE.exec(line);
    if (image) {
      flush();
      out.push(...imageOf(image[2]!, image[1]!));
      continue;
    }
    if (line.includes('|') && TABLE_RULE.test(lines[i + 1] ?? '') && lines[i + 1]!.includes('|')) {
      flush();
      const body: string[][] = [];
      let j = i + 2;
      for (; j < lines.length && lines[j]!.includes('|'); j++) body.push(cellsOf(lines[j]!));
      const table = tableOf(cellsOf(line), body);
      if (table) out.push(table);
      i = j - 1;
      continue;
    }
    // «+» is a bullet too, and an indented line goes on with the item above it.
    const last = kept.length - 1;
    if (/^\s{2,}\S/.test(line) && last >= 0 && LIST_ITEM.test(kept[last]!) && !LIST_ITEM.test(line)) kept[last] += ` ${line.trim()}`;
    else kept.push(line.replace(/^(\s*)\+(\s+)/, '$1-$2'));
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------------------------
// HTML.
/** Elements that go with everything inside them. */
const HIDDEN = /<(script|style|template|noscript|iframe|svg|math|title|textarea|xmp|noembed|noframes|video|audio|select|head|object|plaintext|button)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const COMMENT = /<!--[\s\S]*?(?:-->|$)|<!doctype[^<>]*>|<\?[\s\S]*?\?>/gi;
/** Real elements only: «Edad < 18» and «<tu nombre>» are text. */
const TAG = new RegExp(
  '<(\\/?)(html|body|main|section|article|header|footer|nav|aside|div|p|br|hr|h[1-6]|ul|ol|li|dl|dt|dd|a|strong|b|em|i|u|s|del|ins|strike|mark|small|sub|sup|span|font|big|abbr|cite|q|kbd|samp|var|time|label|code|pre|blockquote|figure|figcaption|picture|source|img|table|caption|colgroup|col|thead|tbody|tfoot|tr|th|td|center|address|details|summary|form|input|embed|link|meta|base|wbr|script|style|iframe)(?=[\\s/>])((?:"[^"]*"|\'[^\']*\'|[^>"\'])*)>',
  'gi',
);

function attribute(attributes: string, name: string): string {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attributes);
  return decodeEntities(found?.[1] ?? found?.[2] ?? found?.[3] ?? '').replace(PRIVATE, '').trim();
}

function imageOf(src: string, alt: string): ArticleBlock[] {
  const said = words(alt);
  if (/^https:\/\/[^\s/]+\/\S+$/i.test(src)) return [{ type: 'image', src, alt: said, caption: '' }];
  if (/^\/[^/\\]\S*$/.test(src)) return [{ type: 'image', src: `https://tricigo.com${src}`, alt: said, caption: '' }];
  // Not an image the apps load: what it says is still worth reading.
  return said ? [{ type: 'paragraph', spans: [{ text: said }] }] : [];
}

function htmlBlocks(html: string): ArticleBlock[] {
  const out: ArticleBlock[] = [];
  /** The text of the element being read. */
  let text = '';
  /** Text outside every element that holds text: it can be Markdown, with its line breaks. */
  let loose = '';
  let holder: 'none' | 'p' | 'pre' | 'caption' | 'h1' | 'h2' = 'none';
  let quotes = 0;
  /** The lists that are open, from the outer one: the mark of an item that has no text yet, and the item being read. */
  const lists: { ordered: boolean; next: number; marker?: string | null; item?: ArticleListItem }[] = [];
  let list: ArticleListItem[] | null = null;
  let table: { header: string[]; rows: string[][]; row: string[] | null; heads: number } | null = null;
  let cell: string | null = null;

  const isLoose = () => holder === 'none' && !lists.length && !quotes && cell === null;
  const add = (piece: string) => {
    if (cell !== null) cell += piece;
    else if (isLoose()) loose += piece;
    else text += piece;
  };
  const push = (block: ArticleBlock) => { out.push(block); list = null; };
  const flush = () => {
    if (loose.trim()) { list = null; out.push(...plainBlocks(loose)); }
    loose = '';
    if (cell !== null) return;
    const spans = inline(text);
    text = '';
    if (!spans.length) return;
    if (holder === 'h1' || holder === 'h2') { push({ type: 'heading', level: holder === 'h1' ? 1 : 2, spans }); return; }
    const last = out[out.length - 1];
    if (holder === 'caption' && last?.type === 'image') { last.caption = spans.map((s) => s.text).join(''); return; }
    if (lists.length) {
      if (!list) { list = []; out.push({ type: 'list', items: list }); }
      const level = lists[lists.length - 1]!;
      if (level.marker === undefined && level.item && level.item === list[list.length - 1]) { addLine(level.item.spans, spans); return; }
      const item: ArticleListItem = { marker: level.marker ?? null, depth: lists.length - 1, spans };
      // A list inside, or an image, came between: what follows is still of the item of this level.
      if (level.marker === undefined && level.item) { item.marker = level.item.marker; item.continues = true; }
      list.push(item);
      level.item = item;
      level.marker = undefined;
      return;
    }
    if (quotes) {
      if (last?.type === 'quote' && !list) addLine(last.spans, spans);
      else push({ type: 'quote', spans });
      return;
    }
    push({ type: 'paragraph', spans });
  };

  const open = (name: string, attributes: string) => {
    switch (name) {
      case 'strong': case 'b': add(BOLD_ON); return;
      case 'em': case 'i': case 'cite': add(ITALIC_ON); return;
      case 'a': { const href = attribute(attributes, 'href'); add(LINK_OFF); if (href) add(LINK_ON + href + LINK_HREF_END); return; }
      case 'br': add('\n'); return;
      case 'q': add('«'); return;
      case 'img': {
        const alt = attribute(attributes, 'alt');
        if (cell !== null) { add(alt); return; }
        flush();
        for (const block of imageOf(attribute(attributes, 'src'), alt)) push(block);
        return;
      }
      // Rows and cells may come without their closing tag: the next one closes them.
      case 'tr':
        if (!table) break;
        close('tr');
        flush();
        holder = 'none';
        table.row = [];
        table.heads = 0;
        return;
      case 'th': case 'td': close('td'); if (table?.row) { cell = ''; if (name === 'th') table.heads++; } return;
    }
    if (INLINE_ELEMENTS.has(name)) return;
    if (cell !== null) { add('\n'); return; }
    flush();
    holder = 'none';
    switch (name) {
      case 'p': case 'dt': case 'dd': case 'summary': case 'address': holder = 'p'; break;
      case 'pre': holder = 'pre'; break;
      case 'figcaption': case 'caption': holder = 'caption'; break;
      case 'h1': case 'h2': holder = 'h1'; break;
      case 'h3': case 'h4': case 'h5': case 'h6': holder = 'h2'; break;
      case 'blockquote': quotes++; break;
      case 'ul': case 'ol': lists.push({ ordered: name === 'ol', next: Number(attribute(attributes, 'start')) || 1 }); break;
      case 'li': {
        const at = lists[lists.length - 1];
        if (!at) { lists.push({ ordered: false, next: 1, marker: null }); break; }
        if (at.ordered) at.next = Number(attribute(attributes, 'value')) || at.next;
        at.marker = at.ordered ? `${at.next++}.` : null;
        at.item = undefined;
        break;
      }
      case 'table': table = { header: [], rows: [], row: null, heads: 0 }; break;
    }
  };

  const close = (name: string) => {
    switch (name) {
      case 'strong': case 'b': add(BOLD_OFF); return;
      case 'em': case 'i': case 'cite': add(ITALIC_OFF); return;
      case 'a': add(LINK_OFF); return;
      case 'q': add('»'); return;
      case 'th': case 'td': if (table?.row && cell !== null) table.row.push(cell); cell = null; return;
      case 'tr':
        close('td');
        if (table?.row?.length) {
          if (!table.header.length && !table.rows.length && table.heads === table.row.length) table.header = table.row;
          else table.rows.push(table.row);
        }
        if (table) table.row = null;
        return;
      case 'table': {
        close('tr');
        const read = table && tableOf(table.header, table.rows);
        table = null;
        cell = null;
        if (read) push(read);
        return;
      }
    }
    if (INLINE_ELEMENTS.has(name)) return;
    if (cell !== null) return;
    flush();
    holder = 'none';
    if (name === 'blockquote') quotes = Math.max(0, quotes - 1);
    if (name === 'ul' || name === 'ol') { lists.pop(); if (!lists.length) list = null; }
    if (name === 'li' && lists.length) lists[lists.length - 1]!.marker = undefined;
  };

  let at = 0;
  const read = (piece: string) => {
    const said = decodeEntities(piece).replace(PRIVATE, '');
    if (cell === null && table && holder !== 'caption') return;
    // The lines of the source are not lines of the page, except in <pre> and in text with no element.
    add(isLoose() || holder === 'pre' ? said : said.replace(/\s+/g, ' '));
  };
  // Nothing after the last «>» can be a tag, and looking there is slow when many are left open.
  for (const tag of html.slice(0, html.lastIndexOf('>') + 1).matchAll(TAG)) {
    read(html.slice(at, tag.index));
    at = (tag.index ?? 0) + tag[0].length;
    if (tag[1]) close(tag[2]!.toLowerCase());
    else open(tag[2]!.toLowerCase(), tag[3]!);
  }
  read(html.slice(at));
  if (table) close('table');
  flush();
  return out;
}

const INLINE_ELEMENTS = new Set([
  'strong', 'b', 'em', 'i', 'cite', 'a', 'br', 'q', 'img', 'th', 'td', 'u', 's', 'del', 'ins', 'strike', 'mark', 'small', 'sub', 'sup', 'span', 'font',
  'big', 'abbr', 'kbd', 'samp', 'var', 'time', 'label', 'code', 'picture', 'source', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'input', 'wbr', 'embed', 'link',
  'meta', 'base', 'script', 'style', 'iframe',
]);

/** The blocks of a post's body, in order. Never throws, and never returns markup. */
export function parseArticleBody(body: string): ArticleBlock[] {
  const shown = body.replace(PRIVATE, '').replace(COMMENT, '');
  return htmlBlocks(shown.includes('>') ? shown.replace(HIDDEN, '') : shown);
}

// ---------------------------------------------------------------------------------------------

export type ArticleLinkTarget = { kind: 'web'; url: string } | { kind: 'app'; path: string };

/**
 * Where a link of a post goes, or null: then it is plain text. Only https, and a path of our own site.
 * With `appRoutes` (the rider app) a path the announcements already open goes inside the app, by their
 * rules; any other opens on tricigo.com. A link that carries a session never opens (announcementCta.ts),
 * nor one with a «%» that cannot be decoded.
 */
export function articleLink(href: string | undefined, appRoutes = false): ArticleLinkTarget | null {
  const to = href?.trim() ?? '';
  if (!isWellEncoded(to)) return null;
  if (/^https:\/\/[^\s/]/i.test(to)) return resolveAnnouncementCta(to).kind === 'external' ? { kind: 'web', url: to } : null;
  if (!/^\/(?![/\\])/.test(to) || resolveAnnouncementCta(`https://tricigo.com${to}`).kind !== 'external') return null;
  const action = resolveAnnouncementCta(to);
  if (appRoutes && action.kind === 'route') return { kind: 'app', path: action.path };
  if (appRoutes && action.kind === 'book') return { kind: 'app', path: '/(tabs)' };
  return { kind: 'web', url: `https://tricigo.com${announcementCtaWebHref(to) ?? to}` };
}
