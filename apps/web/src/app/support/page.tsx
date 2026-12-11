// /support (TG-48). A Server Component, so the help is in the HTML the server
// sends, also without a session: whoever cannot sign in (a login code that does
// not arrive) still finds how to reach support, and a crawler sees the page.
// The account's tickets are the client component SupportTickets, between the
// contact and the questions. Spanish, like /contact and the home FAQ.

import { CONTACT_PHONE, SUPPORT_EMAIL } from '@/lib/contact';
import { SUPPORT_FAQS } from '@/lib/support-faq';
import Link from 'next/link';
import SupportTickets from './SupportTickets';

const card: React.CSSProperties = {
  flex: '1 1 14rem',
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  padding: '0.9rem 1rem',
  background: 'var(--bg-card)',
  border: '1px solid var(--border-light)',
  borderRadius: '0.85rem',
  textDecoration: 'none',
  color: 'var(--text-primary)',
};

const sectionTitle: React.CSSProperties = {
  fontSize: '1.25rem',
  fontWeight: 700,
  margin: '0 0 0.75rem',
  color: 'var(--text-primary)',
};

export default function SupportPage() {
  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: '2.5rem 1rem 3rem' }}>
      <h1 style={{ fontSize: '2rem', fontWeight: 800, margin: '0 0 0.5rem', color: 'var(--text-primary)' }}>
        Soporte
      </h1>
      <p style={{ margin: '0 0 2rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        Estamos disponibles para ayudarte con cualquier consulta sobre TriciGo.
      </p>

      <section aria-labelledby="support-contact-title" style={{ marginBottom: '2.5rem' }}>
        <h2 id="support-contact-title" style={sectionTitle}>
          Contacto
        </h2>
        <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          Nuestro equipo de soporte revisa cada mensaje y te responderá lo antes posible.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' }}>
          <a href={`mailto:${SUPPORT_EMAIL}?subject=Soporte%20TriciGo`} style={card}>
            <span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Correo de soporte</span>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
              {SUPPORT_EMAIL}
            </span>
          </a>
          <a href={`tel:${CONTACT_PHONE}`} style={card}>
            <span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Teléfono</span>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{CONTACT_PHONE}</span>
          </a>
        </div>
        <Link href="/contact" style={{ color: 'var(--primary-text)', fontWeight: 600, fontSize: '0.9rem', textDecoration: 'none' }}>
          Ver la página de contacto
        </Link>
      </section>

      <SupportTickets />

      <section aria-labelledby="support-faq-title">
        <h2 id="support-faq-title" style={sectionTitle}>
          Preguntas frecuentes
        </h2>
        <div className="faq-list" style={{ margin: 0, maxWidth: 'none' }}>
          {SUPPORT_FAQS.map((f) => (
            <details key={f.q} className="faq-item">
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}
