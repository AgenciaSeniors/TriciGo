// Legal and blog text as headings, paragraphs and lists (TG-128: F82, F84, V11).
//
// The /terms and /privacy text in cms_content and the blog posts are plain
// text written in the admin: titles in capitals on their own line ("CONTACTO"),
// "## Título", "1. Título" above its text, lists with "- " or "1. ", and
// paragraphs between blank lines. The pages used to turn every newline into
// <br /> and show the result as one block. This reads the text into blocks
// without changing a word. The pages render the blocks as React elements, so
// nothing in the text is ever parsed as HTML.
//
// A line becomes a heading only when that is unambiguous: "#" titles, or the
// first line of a block that is in capitals, or that starts with a number and
// reads as a title (short, no closing punctuation) with text below it.
// Anything else stays a paragraph.

export type TextBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; lines: string[] }
  | {
      type: 'list';
      ordered: boolean;
      start: number;
      items: string[];
      /**
       * The number written before each item of an ordered list, as the CMS has
       * it (1, 3, 5 or 1, 1, 2 stay so): a clause the text cites by number keeps
       * that number on the page. Empty for a list with "- ".
       */
      numbers: number[];
    };

export type InlinePart =
  | { type: 'text'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'link'; text: string; href: string };

const HASH_HEADING = /^#{1,6}\s+(.+?)\s*#*$/;
const BULLET = /^\s*[-*•]\s+(.+)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.+)$/;

/** A title in capitals: three letters or more and not one lowercase letter. */
function isCapsTitle(line: string): boolean {
  const letters = line.match(/\p{L}/gu) ?? [];
  return letters.length >= 3 && !/\p{Ll}/u.test(line) && line.length <= 120;
}

/** "1. Aceptación": short, and does not end like a sentence. */
function isNumberedTitle(text: string): boolean {
  return text.length <= 80 && !/[.:;,?!…)]$/.test(text);
}

/**
 * The tags lib/sanitize.ts keeps (its ALLOWED_TAGS), without <br>: plain text
 * uses <br /> for its line breaks. A test keeps the two lists equal. This file
 * does not import sanitize.ts because the middleware uses it, and DOMPurify
 * needs a DOM.
 */
export const HTML_TAG_NAMES = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'hr',
  'ul', 'ol', 'li',
  'a', 'strong', 'em', 'b', 'i', 'u', 'span', 'div',
  'img', 'figure', 'figcaption',
  'blockquote', 'pre', 'code',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'sub', 'sup', 'small',
] as const;

const HTML_TAG = new RegExp(`<\\/?(?:${HTML_TAG_NAMES.join('|')})(?=[\\s/>])[^>]*>`, 'i');

/** Named entities a body may use, with what the reader sees. */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  iexcl: String.fromCharCode(0xa1), iquest: String.fromCharCode(0xbf), laquo: '«', raquo: '»', ndash: '–', mdash: '—',
  hellip: '…', copy: '©', reg: '®', trade: '™', euro: '€', deg: '°',
  middot: '·', bull: '•', ordf: 'ª', ordm: 'º',
};
const ACCENTED_ENTITY = /^([a-z])(acute|grave|circ|uml|tilde|cedil|ring)$/i;
const ACCENT_MARK: Record<string, string> = {
  acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308', tilde: '\u0303', cedil: '\u0327', ring: '\u030a',
};
const ENTITY = /&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/gi;

function entityText(name: string): string | null {
  if (name[0] === '#') {
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : null;
  }
  const known = NAMED_ENTITIES[name];
  if (known !== undefined) return known;
  const accented = ACCENTED_ENTITY.exec(name);
  return accented ? (accented[1]! + ACCENT_MARK[accented[2]!.toLowerCase()]!).normalize('NFC') : null;
}

/** Entities as the reader sees them; an entity the browser would not know stays as written. */
export function decodeEntities(text: string): string {
  return text.replace(ENTITY, (whole, name: string) => entityText(name) ?? whole);
}

/**
 * HTML, as the pages used to show every body (sanitized): one of the tags the
 * sanitizer keeps, or an entity ("C&oacute;mo", "&amp;"). Plain text with
 * "<" and ">" ("Edad < 18"), <br /> breaks or a tag the sanitizer never kept
 * stays plain text, shown as written.
 */
export function looksLikeHtml(text: string): boolean {
  if (HTML_TAG.test(text)) return true;
  for (const m of text.matchAll(ENTITY)) if (entityText(m[1]!) !== null) return true;
  return false;
}

const INLINE_TAGS = /<\/?(?:a|strong|em|b|i|u|span|sub|sup|small|code)(?=[\s/>])[^>]*>/gi;
// Elements whose content the sanitizer drops (DOMPurify's FORBID_CONTENTS).
const HIDDEN_ELEMENTS =
  /<(script|style|template|noscript|iframe|svg|math|title|textarea|xmp|noembed|noframes|video|audio|select|head|object|plaintext)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;

/**
 * The words the reader sees in a body, to search them (TG-128, F83). HTML
 * loses its tags (an inline tag joins its word: "Trici<strong>Coin</strong>"
 * is "TriciCoin"), what the page never shows (scripts, styles, comments) and
 * its entities. Plain text keeps "<" and ">" as written and loses only what
 * the page does not show: <br /> and the ** of bold.
 */
export function visibleText(text: string): string {
  if (!looksLikeHtml(text)) return text.replace(/<br\s*\/?>/gi, ' ').replace(/\*\*/g, '');
  return decodeEntities(
    text
      .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
      .replace(HIDDEN_ELEMENTS, ' ')
      .replace(INLINE_TAGS, '')
      .replace(/<\/?[a-z][^>]*>/gi, ' '),
  );
}

function toLines(text: string): string[] {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd());
}

function blockOf(lines: string[]): TextBlock[] {
  const out: TextBlock[] = [];
  let para: string[] = [];
  let list: Extract<TextBlock, { type: 'list' }> | null = null;
  const flush = () => {
    if (para.length) out.push({ type: 'paragraph', lines: para });
    if (list) out.push(list);
    para = [];
    list = null;
  };

  lines.forEach((raw, i) => {
    const line = raw.trim();
    const hash = HASH_HEADING.exec(line);
    if (hash) {
      flush();
      out.push({ type: 'heading', text: hash[1]! });
      return;
    }
    const first = i === 0;
    const next = lines[i + 1]?.trim();
    const numbered = NUMBERED.exec(line);
    if (first && !BULLET.test(line) && (!numbered || isCapsTitle(numbered[2]!)) && isCapsTitle(line)) {
      out.push({ type: 'heading', text: line });
      return;
    }
    if (first && next && numbered && !NUMBERED.test(next) && isNumberedTitle(numbered[2]!)) {
      out.push({ type: 'heading', text: line });
      return;
    }
    const bullet = BULLET.exec(line);
    if (bullet || numbered) {
      const ordered = !bullet;
      if (para.length || (list && list.ordered !== ordered)) flush();
      if (!list) list = { type: 'list', ordered, start: ordered ? Number(numbered![1]) : 1, items: [], numbers: [] };
      list.items.push(bullet ? bullet[1]! : numbered![2]!);
      if (!bullet) list.numbers.push(Number(numbered![1]));
      return;
    }
    if (list) flush();
    para.push(line);
  });
  flush();
  return out;
}

/** The blocks of a plain text, in order. */
export function parseTextBlocks(text: string): TextBlock[] {
  const groups: string[][] = [];
  let current: string[] = [];
  for (const line of toLines(text)) {
    if (line.trim() === '') {
      if (current.length) groups.push(current);
      current = [];
    } else current.push(line);
  }
  if (current.length) groups.push(current);

  const blocks: TextBlock[] = [];
  for (const group of groups) {
    for (const block of blockOf(group)) {
      const prev = blocks[blocks.length - 1];
      // Steps written one per paragraph ("1. …", blank line, "2. …") are one list.
      if (
        block.type === 'list' &&
        prev?.type === 'list' &&
        block.ordered &&
        prev.ordered &&
        block.start === prev.numbers[prev.numbers.length - 1]! + 1
      ) {
        prev.items.push(...block.items);
        prev.numbers.push(...block.numbers);
      } else blocks.push(block);
    }
  }
  return blocks;
}

/** An anchor for a heading: plain ASCII, unique within the page. */
export function headingId(text: string, used: Set<string>): string {
  const base =
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'seccion';
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

export interface TextSection {
  id: string;
  title: string;
  blocks: TextBlock[];
}

/** What comes before the first heading, and one section per heading. */
export function splitSections(blocks: TextBlock[]): { intro: TextBlock[]; sections: TextSection[] } {
  const intro: TextBlock[] = [];
  const sections: TextSection[] = [];
  const used = new Set<string>();
  for (const block of blocks) {
    if (block.type === 'heading') {
      sections.push({ id: headingId(block.text, used), title: block.text, blocks: [] });
    } else if (sections.length) sections[sections.length - 1]!.blocks.push(block);
    else intro.push(block);
  }
  return { intro, sections };
}

/** Only links that go somewhere safe: the web, e-mail, or a page of this site. */
function safeHref(href: string): string | null {
  if (/^(https?:\/\/|mailto:)/i.test(href)) return href;
  if (href.startsWith('/') && !href.startsWith('//')) return href;
  return null;
}

const INLINE =
  /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+)|([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

/** Bold, links, web addresses and e-mails inside a line. Everything else is text. */
export function parseInline(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = parts[parts.length - 1];
    if (last?.type === 'text') last.text += t;
    else parts.push({ type: 'text', text: t });
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    pushText(text.slice(at, start));
    let end = start + m[0].length;
    if (m[1] !== undefined) parts.push({ type: 'strong', text: m[1] });
    else if (m[2] !== undefined) {
      const href = safeHref(m[3]!);
      if (href) parts.push({ type: 'link', text: m[2], href });
      else {
        // Not a link we make: the rest of the text stays as written.
        pushText(text.slice(start));
        return parts;
      }
    } else if (m[4] !== undefined) {
      // A dot or comma right after an address ends the sentence, not the address.
      const url = m[4].replace(/[.,;:!?]+$/, '');
      end = start + url.length;
      parts.push({ type: 'link', text: url, href: url });
    } else {
      const mail = m[5]!.replace(/[.]+$/, '');
      end = start + mail.length;
      parts.push({ type: 'link', text: mail, href: `mailto:${mail}` });
    }
    at = end;
  }
  pushText(text.slice(at));
  return parts;
}
