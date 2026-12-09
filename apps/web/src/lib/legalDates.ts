/**
 * When each legal page that lives in the code last changed its text. The page
 * prints it and the sitemap sends it as lastmod, so they cannot disagree
 * (TG-127). Change it together with the text. /terms and /privacy are in the
 * CMS and have their own updated_at.
 */
export const LEGAL_UPDATED = {
  '/refunds': '2026-05-30',
  '/delivery-policy': '2026-06-10',
  '/aml': '2026-05-30',
  '/cookies': '2026-05-30',
} as const;

/** "30 de mayo de 2026". */
export function legalUpdatedText(path: keyof typeof LEGAL_UPDATED): string {
  return new Intl.DateTimeFormat('es', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(LEGAL_UPDATED[path]));
}
