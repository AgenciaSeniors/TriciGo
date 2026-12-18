'use client';

// The body of /app/driver/profile/documents (see page.tsx). A client component
// so it shows in the language picked on the web; the server still renders it,
// in Spanish, so no JavaScript is needed to read it.

import { useTranslation } from '@tricigo/i18n/web';

const OPEN_DOCUMENTS_IN_APP = 'tricigo-driver://profile/documents';
const PLAY_DRIVER = 'https://play.google.com/store/apps/details?id=app.tricigo.driver';
const APPSTORE_DRIVER = 'https://apps.apple.com/app/id6785157051';

export function DriverDocumentsContent() {
  const { t } = useTranslation('web');
  return (
    <main className="page-main" style={{ justifyContent: 'center' }}>
      <div
        className="page-container"
        style={{
          maxWidth: 420,
          padding: '2rem 1rem',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '1.5rem',
        }}
      >
        <div
          aria-label={t('profile.driver_app_name', { ns: 'common', defaultValue: 'TriciGo Conductor' })}
          style={{
            fontSize: '1.5rem',
            fontWeight: 800,
            letterSpacing: '-0.01em',
            color: 'var(--text-primary)',
            display: 'flex',
            alignItems: 'baseline',
            gap: '0.5rem',
          }}
        >
          <span>
            Trici<span style={{ color: 'var(--primary-text)' }}>Go</span>
          </span>
          <span
            style={{
              fontSize: '0.6875rem',
              fontWeight: 700,
              padding: '0.15rem 0.45rem',
              borderRadius: '999px',
              background: 'var(--primary-alpha-10)',
              color: 'var(--primary-text)',
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
            }}
          >
            {t('app_bridge.driver_badge', { defaultValue: 'Conductor' })}
          </span>
        </div>

        <div style={{ textAlign: 'center', maxWidth: 360 }}>
          <h1
            style={{
              fontSize: 'clamp(1.5rem, 5vw, 1.875rem)',
              fontWeight: 800,
              lineHeight: 1.2,
              letterSpacing: '-0.02em',
              margin: '0 0 0.75rem',
              color: 'var(--text-primary)',
            }}
          >
            {t('app_bridge.documents_title', { defaultValue: 'Vuelve a subir tu documento desde la app' })}
          </h1>
          <p style={{ fontSize: '0.9375rem', lineHeight: 1.55, color: 'var(--text-secondary)', margin: 0 }}>
            {t('app_bridge.documents_body_intro', {
              defaultValue: 'Los documentos se suben en la app TriciGo Conductor, desde tu celular. Ábrela, entra en',
            })}{' '}
            <strong style={{ color: 'var(--text-primary)' }}>{t('profile.title', { ns: 'common', defaultValue: 'Perfil' })}</strong>{' '}
            {t('app_bridge.documents_body_then', { defaultValue: 'y después en' })}{' '}
            <strong style={{ color: 'var(--text-primary)' }}>{t('profile.documents', { ns: 'common', defaultValue: 'Documentos' })}</strong>
            {t('app_bridge.documents_body_and_tap', { defaultValue: ', y toca' })}{' '}
            <strong style={{ color: 'var(--text-primary)' }}>{t('app_bridge.documents_reupload', { defaultValue: 'Re-subir documento' })}</strong>{' '}
            {t('app_bridge.documents_body_end', { defaultValue: 'en el que no aprobamos.' })}
          </p>
        </div>

        <a
          href={OPEN_DOCUMENTS_IN_APP}
          className="btn-base btn-primary-solid"
          style={{ width: '100%', minHeight: 52, fontSize: '1rem', fontWeight: 700 }}
        >
          {t('app_bridge.open_driver_app', { defaultValue: 'Abrir en TriciGo Conductor' })}
        </a>

        <div style={{ width: '100%', textAlign: 'center' }}>
          <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0 0 0.625rem' }}>
            {t('app_bridge.no_app_on_phone', { defaultValue: '¿No tienes la app en este celular?' })}
          </p>
          <div style={{ display: 'flex', gap: '0.625rem', justifyContent: 'center', flexWrap: 'wrap' }}>
            <a href={PLAY_DRIVER} target="_blank" rel="noopener noreferrer" className="btn-base btn-secondary-outline">
              Google Play
            </a>
            <a href={APPSTORE_DRIVER} target="_blank" rel="noopener noreferrer" className="btn-base btn-secondary-outline">
              App Store
            </a>
          </div>
        </div>

        <p
          style={{
            fontSize: '0.75rem',
            color: 'var(--text-tertiary)',
            textAlign: 'center',
            margin: '0.25rem 0 0',
            lineHeight: 1.4,
          }}
        >
          {t('app_bridge.documents_questions', { defaultValue: '¿Preguntas sobre tu documento? Escríbenos a' })}{' '}
          <a href="mailto:soporte@tricigo.com" style={{ color: 'var(--primary-text)' }}>
            soporte@tricigo.com
          </a>
          .
        </p>
      </div>
    </main>
  );
}
