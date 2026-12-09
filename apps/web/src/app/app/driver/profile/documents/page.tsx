// ============================================================
// TriciGo — landing for `https://tricigo.com/app/driver/profile/documents`.
//
// The "documento rechazado" e-mail (driver_document_rejected.ts) links here.
// When the driver app is installed and Android hands it the link (intent
// filter pathPrefix=/app/driver), the app opens its own documents screen
// (apps/driver/app/app/driver/profile/documents.tsx) and this page is never
// seen. Everywhere else (iPhone, a computer, the link opened in the browser,
// "Open supported links" turned off) the link used to end on a 404.
//
// Documents are uploaded only in the driver app, so this page says where and
// how, opens the app through its scheme (tricigo-driver://profile/documents)
// and links the stores. A server component: no JavaScript is needed to read it.
// ============================================================

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Volver a subir tu documento',
  robots: { index: false, follow: false },
};

const OPEN_DOCUMENTS_IN_APP = 'tricigo-driver://profile/documents';
const PLAY_DRIVER = 'https://play.google.com/store/apps/details?id=app.tricigo.driver';
const APPSTORE_DRIVER = 'https://apps.apple.com/app/id6785157051';

export default function DriverDocumentsLanding() {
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
          aria-label="TriciGo Conductor"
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
            Conductor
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
            Vuelve a subir tu documento desde la app
          </h1>
          <p style={{ fontSize: '0.9375rem', lineHeight: 1.55, color: 'var(--text-secondary)', margin: 0 }}>
            Los documentos se suben en la app TriciGo Conductor, desde tu celular. Ábrela, entra en{' '}
            <strong style={{ color: 'var(--text-primary)' }}>Perfil</strong> y después en{' '}
            <strong style={{ color: 'var(--text-primary)' }}>Documentos</strong>, y toca{' '}
            <strong style={{ color: 'var(--text-primary)' }}>Re-subir documento</strong> en el que no aprobamos.
          </p>
        </div>

        <a
          href={OPEN_DOCUMENTS_IN_APP}
          className="btn-base btn-primary-solid"
          style={{ width: '100%', minHeight: 52, fontSize: '1rem', fontWeight: 700 }}
        >
          Abrir en TriciGo Conductor
        </a>

        <div style={{ width: '100%', textAlign: 'center' }}>
          <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0 0 0.625rem' }}>
            ¿No tienes la app en este celular?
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
          ¿Preguntas sobre tu documento? Escríbenos a{' '}
          <a href="mailto:soporte@tricigo.com" style={{ color: 'var(--primary-text)' }}>
            soporte@tricigo.com
          </a>
          .
        </p>
      </div>
    </main>
  );
}
