'use client';

import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n/web';

/** The body of the not-found page (not-found.tsx), in the web's language. */
export function NotFoundContent() {
  const { t } = useTranslation('web');
  return (
    <main style={{ maxWidth: 640, margin: '0 auto', padding: '4rem 1.5rem', textAlign: 'center' }}>
      <p style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--primary)', marginBottom: '0.5rem' }}>404</p>
      <h1 style={{ fontSize: '2rem', fontWeight: 800, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>
        {t('not_found.title', { defaultValue: 'No encontramos esta página' })}
      </h1>
      <p style={{ color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: '2rem' }}>
        {t('not_found.desc', { defaultValue: 'Puede que el enlace esté mal escrito o que la página ya no exista.' })}
      </p>
      <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
        <Link href="/" className="btn-base btn-primary-solid">
          {t('common.go_home', { defaultValue: 'Ir al inicio' })}
        </Link>
        <Link href="/blog" className="btn-base btn-secondary-outline">
          {t('not_found.blog', { defaultValue: 'Ver el blog' })}
        </Link>
      </div>
    </main>
  );
}
