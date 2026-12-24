import { describe, expect, it } from 'vitest';
import { bulkCampaignHtml } from './email-templates/bulk_campaign.ts';
import { winBackHtml } from './email-templates/win_back.ts';
import { isHeaderSafeUrl, isMarketingToken, listUnsubscribeHeaders, marketingToken, unsubscribeLinks } from './marketing-unsubscribe.ts';

const ANA = 'a1000000-0000-4000-8000-000000000001';
const links = () => unsubscribeLinks({ secret: 's', webOrigin: 'https://tricigo.com/', supabaseUrl: 'https://x.supabase.co/', userId: ANA });

/** The link of the footer as the page reads it: the href of the e-mail, without its HTML entities. */
function linkOf(html: string) {
  const href = html.match(/<a href="([^"]*correos\/baja[^"]*)"/)?.[1]?.replace(/&amp;/g, '&') ?? '';
  const url = new URL(href);
  return { page: url.origin + url.pathname + url.search, params: new URLSearchParams(url.hash.slice(1)) };
}

describe('the unsubscribe link of marketing e-mails', () => {
  it.each([
    ['campaign', (url?: string) => bulkCampaignHtml({ full_name: 'Ana', body_html: '<p>Hola</p>', unsubscribe_url: url })],
    ['win_back', (url?: string) => winBackHtml({ full_name: 'Ana', days_since_last_ride: 9, unsubscribe_url: url })],
  ])('%s: the footer opens the page with a link that works, and nothing of it in the query string', async (_, render) => {
    const { page, params } = linkOf(render((await links()).page));
    expect(page).toBe('https://tricigo.com/correos/baja');
    expect(await isMarketingToken('s', params.get('u') ?? '', params.get('t') ?? '')).toBe(true);
    // Without a link (a function deployed before this), the text it had: support takes them off.
    expect(render()).toContain('Responde a este mensaje');
    expect(render((await links()).page)).not.toContain('Responde a este mensaje');
  });

  it('is armoured against the "=XX" that a mail chain once decoded, in the body and in the header', async () => {
    const { page, oneClick } = await links();
    expect(page).not.toMatch(/=[0-9a-f]{2}/i);
    expect(oneClick).not.toMatch(/=[0-9a-f]{2}/i);
  });

  it('is good for one account, whatever the case of its id', async () => {
    const token = await marketingToken('s', ANA);
    expect(await isMarketingToken('s', ANA.toUpperCase(), token)).toBe(true);
    expect(await isMarketingToken('s', ANA.replace('1', '2'), token)).toBe(false);
    expect(await isMarketingToken('other', ANA, token)).toBe(false);
  });

  it('gives the two headers of RFC 8058, and only takes one plain https address', async () => {
    const { oneClick } = await links();
    const url = new URL(oneClick);
    expect(url.origin + url.pathname).toBe('https://x.supabase.co/functions/v1/marketing-unsubscribe');
    expect(Object.fromEntries(url.searchParams)).toEqual({ u: ANA, t: await marketingToken('s', ANA) });
    expect(listUnsubscribeHeaders(oneClick)).toEqual({ 'List-Unsubscribe': `<${oneClick}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    expect(isHeaderSafeUrl(oneClick)).toBe(true);
    for (const bad of [undefined, 1, '', 'http://x.co', 'mailto:a@x.co', 'https://x.co/>, <https://evil', 'https://x.co\r\nBcc: a@x.co']) {
      expect(isHeaderSafeUrl(bad)).toBe(false);
    }
  });
});
