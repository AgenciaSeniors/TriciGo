'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { Wordmark } from '@/components/ui/Wordmark';

export default function ChatError({ reset }: { error: Error; reset: () => void }) {
  const { t } = useTranslation('web');
  return (
    <main
      style={{
        minHeight: '60vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 'var(--space-md)',
        padding: 'var(--space-lg)',
        textAlign: 'center',
      }}
    >
      <Wordmark />
      <div role="alert">
        <h1 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)' }}>
          {t('chat.error_title')}
        </h1>
        <p style={{ marginTop: 'var(--space-sm)', color: 'var(--text-secondary)' }}>
          {t('common:errors.generic')}
        </p>
      </div>
      <button type="button" className="btn-base btn-primary-solid" onClick={reset}>
        {t('common:retry')}
      </button>
    </main>
  );
}
