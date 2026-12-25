'use client';

import { useEffect } from 'react';
import { useTranslation } from '@tricigo/i18n/web';

export default function BookError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useTranslation('web');
  useEffect(() => {
    console.error('[Book] Unhandled error:', error);
  }, [error]);

  return (
    <div
      role="alert"
      style={{
        minHeight: '60vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        paddingBlock: '2rem',
        paddingInline: 'min(2rem, 5vw)',
        maxWidth: '100%',
        boxSizing: 'border-box',
        textAlign: 'center',
      }}
    >
      <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>
        {t('book.error_page_title', { defaultValue: 'Error al cargar la reserva' })}
      </h2>
      <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem', fontSize: '0.875rem', maxWidth: 400 }}>
        {t('book.error_page_body', { defaultValue: 'Hubo un problema cargando esta página. Intenta recargar para obtener la versión más reciente.' })}
      </p>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: '0.75rem',
          maxWidth: '100%',
        }}
      >
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            background: 'var(--primary)',
            color: 'var(--on-primary)',
            border: 'none',
            minHeight: 44,
            paddingBlock: '0.65rem',
            paddingInline: 'min(1.5rem, 4vw)',
            maxWidth: '100%',
            whiteSpace: 'normal',
            overflowWrap: 'break-word',
            borderRadius: '0.5rem',
            fontFamily: 'inherit',
            fontSize: '0.875rem',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {t('book.error_page_reload', { defaultValue: 'Recargar página' })}
        </button>
        <button
          type="button"
          onClick={reset}
          style={{
            background: 'transparent',
            color: 'var(--primary-text)',
            border: '2px solid var(--primary)',
            minHeight: 44,
            paddingBlock: '0.65rem',
            paddingInline: 'min(1.5rem, 4vw)',
            maxWidth: '100%',
            whiteSpace: 'normal',
            overflowWrap: 'break-word',
            borderRadius: '0.5rem',
            fontFamily: 'inherit',
            fontSize: '0.875rem',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {t('common:retry', { defaultValue: 'Reintentar' })}
        </button>
      </div>
    </div>
  );
}
