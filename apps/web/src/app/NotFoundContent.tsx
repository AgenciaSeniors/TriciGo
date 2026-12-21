'use client';

import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n/web';

// At larger text sizes the guest header grows past the global 80px
// scroll padding. Keep the focus ring clear in both tab directions.
const recoveryLinkSpacing = {
  scrollMarginBlockStart: 'min(6rem, 35vh)',
  scrollMarginBlockEnd: '4px',
};

// The server sends it in Spanish; a language saved in the browser is applied
// after mount, like on the rest of the site: the web's useTranslation renders the
// first pass in Spanish, so hydration matches (src/__tests__/hydrationLanguage.test.tsx).
//
// The links use the text colours and not the orange of the other buttons:
// white on --primary, or --primary on white, reads at 3.33:1, under the 4.5:1
// that text of this size needs (src/__tests__/notFoundPage.test.tsx).
export function NotFoundContent() {
  const { t } = useTranslation('web');
  return (
    <main style={{ maxWidth: 640, margin: '0 auto', padding: '4rem min(5vw, 1.5rem)', textAlign: 'center', overflowWrap: 'anywhere' }}>
      <p style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>404</p>
      <h1
        style={{
          // Keep “encontramos” on one line at 320 px with the root font doubled.
          fontSize: 'clamp(1.25rem, 0.5rem + 7.5vw, 2rem)',
          fontWeight: 800,
          marginBottom: '0.75rem',
          color: 'var(--text-primary)',
        }}
      >
        {t('not_found.title')}
      </h1>
      <p style={{ color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: '2rem' }}>{t('not_found.body')}</p>
      <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
        <Link href="/" className="btn-base" style={{ ...recoveryLinkSpacing, background: 'var(--text-primary)', color: 'var(--bg)' }}>
          {t('not_found.home')}
        </Link>
        <Link
          href="/blog"
          className="btn-base"
          style={{ ...recoveryLinkSpacing, color: 'var(--text-primary)', border: '1.5px solid var(--text-primary)' }}
        >
          {t('not_found.blog')}
        </Link>
      </div>
    </main>
  );
}
