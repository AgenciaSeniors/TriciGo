// ============================================================
// TriciGo — Campaign (bulk) email template
//
// Used by send-bulk-email for the admin/marketing campaigns. The body is
// the campaign's own HTML (send-campaign escapes the message it builds);
// this template only adds the greeting, the optional promo code and the
// shared brand layout, so campaigns look like every other TriciGo email
// (#1290: the all-white logo on the brand orange).
// ============================================================

import { wrapHtml, COLORS, FONT_STACK, escapeHtml, unsubscribeNote } from './_layout.ts';

export interface BulkCampaignData {
  full_name?: string | null;
  /** Campaign body, already HTML. Inserted as is. */
  body_html: string;
  promo_code?: string | null;
  /** The reader's own link to stop marketing e-mail (_shared/marketing-unsubscribe.ts). */
  unsubscribe_url?: string | null;
}

export function bulkCampaignHtml(data: BulkCampaignData): string {
  const name = data.full_name?.trim();
  const greeting = name ? `Hola ${escapeHtml(name)},` : 'Hola,';

  const promoBlock = data.promo_code
    ? `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin: 20px 0;">
      <tr>
        <td bgcolor="${COLORS.primaryLight}" style="padding: 16px; border-radius: 8px; text-align: center;">
          <p style="margin: 0; font-family: ${FONT_STACK}; font-size: 12px; color: ${COLORS.muted};">Usa el código:</p>
          <p style="margin: 4px 0 0; font-family: ui-monospace, monospace; font-size: 22px; font-weight: 700; color: ${COLORS.primaryDark};">${escapeHtml(data.promo_code)}</p>
        </td>
      </tr>
    </table>`
    : '';

  const body = `
    <p style="margin: 0 0 16px; font-family: ${FONT_STACK}; font-size: 16px; color: ${COLORS.ink};">
      ${greeting}
    </p>
    ${data.body_html}
    ${promoBlock}
  `;

  return wrapHtml({
    body,
    footerNote: unsubscribeNote(data.unsubscribe_url),
  });
}
