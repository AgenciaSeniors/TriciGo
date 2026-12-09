import type { Metadata } from 'next';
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
 * The code a share card may show, in capitals, or null.
 *
 * It comes from the URL, so anyone can put any text there. Only letters and
 * digits are shown, or tricigo.com/promo/<text> would put that text in a
 * TriciGo preview. Referral, gift and promo codes are all letters and digits.
 */
export function shareCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  value = value.trim();
  return /^[A-Za-z0-9]{3,24}$/.test(value) ? value.toUpperCase() : null;
}

interface CodeLinkCopy {
  /** Share title. Tab title too: the root template adds "| TriciGo" unless it already names TriciGo. */
  title: string;
  description: (code: string | null) => string;
  /** The line above the code in the image. */
  codeLabel: string;
  /** Alt text of the image. */
  alt: string;
}

const COPY: Record<CodeLinkKind, CodeLinkCopy> = {
  refer: {
    title: '¡Te invitaron a TriciGo!',
    description: (code) =>
      code
        ? `Crea tu cuenta con el código ${code} y pide tu primer viaje.`
        : 'Crea tu cuenta con el código de quien te invitó y pide tu primer viaje.',
    codeLabel: 'Código de invitación',
    alt: 'Invitación a TriciGo',
  },
  promo: {
    title: '¡Tienes un descuento!',
    description: (code) =>
      code
        ? `Usa el código ${code} en tu próximo viaje con TriciGo.`
        : 'Aplica este código promocional en tu próximo viaje con TriciGo.',
    codeLabel: 'Código promocional',
    alt: 'Descuento en TriciGo',
  },
  gift: {
    title: 'Regálale saldo en TriciGo',
    description: () => 'Abre el enlace para enviarle saldo de TriciGo a quien te lo compartió.',
    codeLabel: 'Código para regalar',
    alt: 'Regalo de saldo en TriciGo',
  },
};

export function codeLinkAlt(kind: CodeLinkKind): string {
  return COPY[kind].alt;
}

/**
 * Title, description and share card of a code link. No og:url, so the card
 * keeps the address that was shared. The image comes from the folder's
 * opengraph-image.tsx, which Next puts before the site image.
 */
export function codeLinkMetadata(kind: CodeLinkKind, rawCode: string | null | undefined): Metadata {
  const copy = COPY[kind];
  const description = copy.description(shareCode(rawCode));
  return {
    title: /tricigo/i.test(copy.title) ? { absolute: copy.title } : copy.title,
    description,
    robots: NO_INDEX,
    ...pageShareMetadata({ title: copy.title, description }),
  };
}

/** What the share image of a code link says. */
export function codeLinkImageText(
  kind: CodeLinkKind,
  rawCode: string | null | undefined,
): { headline: string; codeLabel: string; code: string | null } {
  const copy = COPY[kind];
  return { headline: copy.title, codeLabel: copy.codeLabel, code: shareCode(rawCode) };
}
