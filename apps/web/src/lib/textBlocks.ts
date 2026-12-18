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
  | { type: 'list'; ordered: boolean; start: number; items: string[] };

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

/** HTML with structure, as opposed to plain text that only has <br /> line breaks. */
export function looksLikeHtml(text: string): boolean {
  return /<\/?(p|h[1-6]|ul|ol|li|div|strong|em|b|i|a|span|table|blockquote|img|figure)\b[^>]*>/i.test(text);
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
      out.push({ type: 'heading', text: hash[1] });
      return;
    }
    const first = i === 0;
    const next = lines[i + 1]?.trim();
    const numbered = NUMBERED.exec(line);
    if (first && !BULLET.test(line) && (!numbered || isCapsTitle(numbered[2])) && isCapsTitle(line)) {
      out.push({ type: 'heading', text: line });
      return;
    }
    if (first && next && numbered && !NUMBERED.test(next) && isNumberedTitle(numbered[2])) {
      out.push({ type: 'heading', text: line });
      return;
    }
    const bullet = BULLET.exec(line);
    if (bullet || numbered) {
      const ordered = !bullet;
      if (para.length || (list && list.ordered !== ordered)) flush();
      if (!list) list = { type: 'list', ordered, start: ordered ? Number(numbered![1]) : 1, items: [] };
      list.items.push(bullet ? bullet[1] : numbered![2]);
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
        block.start === prev.start + prev.items.length
      ) {
        prev.items.push(...block.items);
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
    } else if (sections.length) sections[sections.length - 1].blocks.push(block);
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
      const href = safeHref(m[3]);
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
      const mail = m[5].replace(/[.]+$/, '');
      end = start + mail.length;
      parts.push({ type: 'link', text: mail, href: `mailto:${mail}` });
    }
    at = end;
  }
  pushText(text.slice(at));
  return parts;
}
