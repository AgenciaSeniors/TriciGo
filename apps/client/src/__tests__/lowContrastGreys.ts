// TG-100 — the detector behind lowContrastGreysGuard.test.ts, kept apart so its
// own cases (lowContrastGreysDetector.test.ts) can prove what it catches and
// what it lets through.
//
// Three ways a grey below 4.5:1 on a light surface reaches a text colour:
//   1. a literal hex (`color: '#9ca3af'`, `textFaint: '#999'`);
//   2. a palette token in a style (`color: colors.neutral[400]`) or as a
//      placeholder colour (`placeholderTextColor={colors.neutral[400]}`);
//   3. a class (`text-neutral-400`, `text-gray-400`, `placeholder:text-…`).
// Not text, so not matched: `color=` JSX props (icons, 3:1), borders,
// backgrounds, and the branch a condition on the dark theme picks
// (`isDark ? colors.neutral[400] : …`, `dark:text-neutral-400`).

/** A low grey, as a quoted hex or as a palette token. */
const LOW_GREY = /['"]#(?:a3a3a3|9ca3af|999999|999|888888|888|94a3b8|6b7f8f|737373)['"]|\bcolors\.(?:neutral|gray)\[(?:300|400)\]/gi;
/**
 * Where a value is a text colour: a style's `color:` key, a palette's
 * `text…:` key, a `placeholderTextColor`. Not a `color=` JSX prop: that is an
 * icon's colour (3:1 is enough for icons).
 */
const TEXT_VALUE = /(?<![\w.])(?:color\s*:|text(?:Subtle|Faint|Muted)\s*:|placeholderTextColor\s*(?::|=\s*\{|=(?=\s*['"])))/g;
/** A low grey class that is not the dark-theme variant. */
const CLASS = /(?<!dark:)(?<![\w-])(?:placeholder:)?text-(?:neutral|gray)-(?:300|400)\b/g;
/** Text right before a token that makes it the dark branch: `isDark ?`, `mode === 'dark' ?`, `forceDark ? {`. */
const DARK_BRANCH = /dark['"]?\s*\)?\s*\?$/i;
const isDarkBranch = (before: string) => DARK_BRANCH.test(before.replace(/[\s{('"`]+$/, ''));

export interface Hit {
  index: number;
  text: string;
}

/** The value after `color:` / `placeholderTextColor={`: up to a `,` `;` `}` or newline at depth 0. */
function valueAt(source: string, start: number): string {
  let depth = 0;
  for (let i = start; i < source.length && i < start + 240; i++) {
    const ch = source[i]!;
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) return source.slice(start, i);
      depth--;
    } else if (depth === 0 && (ch === ',' || ch === ';' || ch === '\n')) return source.slice(start, i);
  }
  return source.slice(start, start + 240);
}

export function findLowGreys(source: string): Hit[] {
  const found: Hit[] = [];
  for (const m of source.matchAll(TEXT_VALUE)) {
    if (isDarkBranch(source.slice(Math.max(0, m.index - 60), m.index))) continue;
    const start = m.index + m[0].length;
    const value = valueAt(source, start);
    for (const t of value.matchAll(LOW_GREY)) {
      if (isDarkBranch(value.slice(0, t.index))) continue;
      found.push({ index: m.index, text: m[0] + value });
      break;
    }
  }
  for (const m of source.matchAll(CLASS)) {
    if (isDarkBranch(source.slice(Math.max(0, m.index - 60), m.index))) continue;
    found.push({ index: m.index, text: m[0] });
  }
  return found.sort((a, b) => a.index - b.index);
}
