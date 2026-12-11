import type { Metadata } from 'next';
import Link from 'next/link';

// What a notFound() and an unknown route show (TG-16). Next's default page is
// in English, and since the root layout no longer streams every page, its
// "404: This page could not be found." also became the tab title. Next adds
// <meta name="robots" content="noindex"> to this page by itself.
export const metadata: Metadata = {
  title: 'Página no encontrada',
};

export default function NotFound() {
  return (
    <main style={{ maxWidth: 640, margin: '0 auto', padding: '4rem 1.5rem', textAlign: 'center' }}>
      <p style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--primary-text)', marginBottom: '0.5rem' }}>404</p>
      <h1 style={{ fontSize: '2rem', fontWeight: 800, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>
        No encontramos esta página
      </h1>
      <p style={{ color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: '2rem' }}>
        Puede que el enlace esté mal escrito o que la página ya no exista.
      </p>
      <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
        <Link href="/" className="btn-base btn-primary-solid">
          Ir al inicio
        </Link>
        <Link href="/blog" className="btn-base btn-secondary-outline">
          Ver el blog
        </Link>
      </div>
    </main>
  );
}
