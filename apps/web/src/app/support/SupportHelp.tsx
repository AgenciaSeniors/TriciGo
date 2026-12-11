'use client';

// The help of /support (TG-48): the H1, how to reach support and the frequently
// asked questions. A client component so it follows the web's language, and
// rendered on the server like every client component: the HTML the server
// sends has all of it, in Spanish, also without a session (whoever cannot sign
// in still finds how to reach support, and a crawler sees the page). Nothing in
// it waits for the session. The account's tickets are SupportTickets, between
// the contact and the questions.

import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n/web';
import { CONTACT_PHONE, SUPPORT_EMAIL } from '@/lib/contact';
import { SUPPORT_FAQS } from '@/lib/support-faq';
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

export default function SupportHelp() {
  const { t } = useTranslation('web');
  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: '2.5rem 1rem 3rem' }}>
      <h1 style={{ fontSize: '2rem', fontWeight: 800, margin: '0 0 0.5rem', color: 'var(--text-primary)' }}>
        {t('common:support.title', { defaultValue: 'Soporte' })}
      </h1>
      <p style={{ margin: '0 0 2rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        {t('support.page_intro', { defaultValue: 'Estamos disponibles para ayudarte con cualquier consulta sobre TriciGo.' })}
      </p>

      <section aria-labelledby="support-contact-title" style={{ marginBottom: '2.5rem' }}>
        <h2 id="support-contact-title" style={sectionTitle}>
          {t('common:profile.help_contact', { defaultValue: 'Contacto' })}
        </h2>
        <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {t('support.contact_intro', { defaultValue: 'Nuestro equipo de soporte revisa cada mensaje y te responderá lo antes posible.' })}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' }}>
          <a href={`mailto:${SUPPORT_EMAIL}?subject=Soporte%20TriciGo`} style={card}>
            <span style={{ fontSize: '0.95rem', fontWeight: 700 }}>{t('support.email_label', { defaultValue: 'Correo de soporte' })}</span>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
              {SUPPORT_EMAIL}
            </span>
          </a>
          <a href={`tel:${CONTACT_PHONE}`} style={card}>
            <span style={{ fontSize: '0.95rem', fontWeight: 700 }}>{t('common:profile.phone', { defaultValue: 'Teléfono' })}</span>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{CONTACT_PHONE}</span>
          </a>
        </div>
        <Link href="/contact" style={{ color: 'var(--primary)', fontWeight: 600, fontSize: '0.9rem', textDecoration: 'none' }}>
          {t('support.contact_page_link', { defaultValue: 'Ver la página de contacto' })}
        </Link>
      </section>

      <SupportTickets />

      <section aria-labelledby="support-faq-title">
        <h2 id="support-faq-title" style={sectionTitle}>
          {t('common:support.faq_title', { defaultValue: 'Preguntas frecuentes' })}
        </h2>
        <div className="faq-list" style={{ margin: 0, maxWidth: 'none' }}>
          {SUPPORT_FAQS.map((f) => (
            <details key={f.qKey} className="faq-item">
              <summary>{t(f.qKey, { defaultValue: f.defaultQ })}</summary>
              <p>{t(f.aKey, { defaultValue: f.defaultA })}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}
