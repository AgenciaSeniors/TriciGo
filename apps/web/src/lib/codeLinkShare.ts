import type { Metadata } from 'next';
import en from '@tricigo/i18n/locales/en/web.json';
import es from '@tricigo/i18n/locales/es/web.json';
import pt from '@tricigo/i18n/locales/pt/web.json';
import { NO_INDEX, pageShareMetadata } from './siteMetadata';

/**
 * Share cards of the code links (TG-16, gap 7): /refer/<code>, /promo/<code>
 * and /gift/<code>. Their pages are client components with no metadata, so
 * WhatsApp showed the home page's preview. Each [code] folder has a layout.tsx
 * that calls codeLinkMetadata and an opengraph-image.tsx that draws
 * codeLinkImageText (src/__tests__/codeLinkShare.test.ts).
 */
export type CodeLinkKind = 'refer' | 'promo' | 'gift';

/**
 * The card texts in each language. They come straight from the files: the cards
 * run on the server, where @tricigo/i18n fails as soon as it is imported
 * (react-i18next calls createContext, src/__tests__/codeLinkShareServer.test.ts).
 */
const TEXTS: Record<'es' | 'en' | 'pt', Record<string, string>> = { es: es.code_share, en: en.code_share, pt: pt.code_share };

/** The languages the card texts exist in. The public link is shared in Spanish. */
export type CodeLinkLocale = keyof typeof TEXTS;
const DEFAULT_LOCALE: CodeLinkLocale = 'es';

/**
 * The shapes of code a share card may show.
 *
 * It comes from the URL, so anyone can put any text there. Only letters and
 * digits are shown, or tricigo.com/promo/<text> would put that text in a
 * TriciGo preview. Two kinds of link take more:
 * - /refer, the acquisition codes of sign-up (BOLSAS-VEDADO), which may have
 *   hyphens: the shape of acquisition_codes.code in migration 00619.
 * - /promo, what support typed in the panel (VERANO-20, VERANO_20). The panel
 *   has no rule for it; any other sign leaves the card without the code.
 */
const CODE_SHAPE: Record<CodeLinkKind, RegExp> = {
  refer: /^[A-Z0-9-]{3,24}$/i,
  promo: /^[A-Z0-9_-]{3,24}$/i,
  gift: /^[A-Z0-9]{3,24}$/i,
};

/**
 * The code a share card may show, in capitals, or null.
 *
 * It takes the [code] of the route as Next gives it, and must not decode it: the
 * layout and the image that it names get the same text, the code of the link after
 * encodeURIComponent, which leaves letters, digits, "-" and "_" as they are. So the
 * two agree. The pages ignore the spaces around a code (codeFromParam), and so
 * does this.
 */
export function shareCode(param: string | null | undefined, kind: CodeLinkKind): string | null {
  const code = param?.replace(/^(?:\s|%20)+|(?:\s|%20)+$/g, '') ?? '';
  return CODE_SHAPE[kind].test(code) ? code.toUpperCase() : null;
}

/** A card text from the `code_share` group of the web catalogue (es, en, pt). */
function cardText(locale: CodeLinkLocale, key: string, code?: string): string {
  const text = TEXTS[locale][key] ?? TEXTS[DEFAULT_LOCALE][key] ?? key;
  return code === undefined ? text : text.replace('{{code}}', code);
}

function description(kind: CodeLinkKind, code: string | null, locale: CodeLinkLocale): string {
  if (kind === 'gift') return cardText(locale, 'gift_desc');
  return code ? cardText(locale, `${kind}_desc`, code) : cardText(locale, `${kind}_desc_no_code`);
}

export function codeLinkAlt(kind: CodeLinkKind, locale: CodeLinkLocale = DEFAULT_LOCALE): string {
  return cardText(locale, `${kind}_alt`);
}

/**
 * Title, description and share card of a code link. No og:url, so the card
 * keeps the address that was shared. The image comes from the folder's
 * opengraph-image.tsx, which Next puts before the site image.
 */
export function codeLinkMetadata(
  kind: CodeLinkKind,
  param: string | null | undefined,
  locale: CodeLinkLocale = DEFAULT_LOCALE,
): Metadata {
  const title = cardText(locale, `${kind}_title`);
  const text = description(kind, shareCode(param, kind), locale);
  return {
    title: /tricigo/i.test(title) ? { absolute: title } : title,
    description: text,
    robots: NO_INDEX,
    ...pageShareMetadata({ title, description: text }),
  };
}

/** What the share image of a code link says. */
export function codeLinkImageText(
  kind: CodeLinkKind,
  param: string | null | undefined,
  locale: CodeLinkLocale = DEFAULT_LOCALE,
): { headline: string; codeLabel: string; code: string | null; tagline: string } {
  return {
    headline: cardText(locale, `${kind}_title`),
    codeLabel: cardText(locale, `${kind}_label`),
    code: shareCode(param, kind),
    tagline: cardText(locale, 'image_tagline'),
  };
}
