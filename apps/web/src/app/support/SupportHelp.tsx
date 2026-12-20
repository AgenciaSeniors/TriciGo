'use client';

// The help and the contact of /support (TG-48), with the account's tickets
// (SupportTickets) between them. Every text goes through the web i18n (es, en,
// pt). i18n is initialised at module load (providers.tsx), so the server renders
// this in Spanish, the default, and the visitor's saved language applies after
// mount: the help and the contact are in the HTML the server sends, also without
// a session.

import { CONTACT_PHONE, SUPPORT_EMAIL } from '@/lib/contact';
import { SUPPORT_FAQ_NUMBERS } from '@/lib/support-faq';
import { useTranslation } from '@tricigo/i18n/web';
import { useSupportPhones } from '@tricigo/api';
import { orderSupportPhones, primarySupportPhone, supportWhatsAppUrl } from '@tricigo/utils';
import { useSupportPhone } from '@/lib/useSupportPhone';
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

export default function SupportHelp() {
  const { t } = useTranslation('web');
  // Support WhatsApp, for everyone (TG-18, point 8): the operator on shift when
  // the server names one (get_support_contact, 00683) and else the first number
  // of platform_config (00682). Both are public reads, so a visitor without a
  // session (a login code that does not arrive) can write too.
  const { phone: contactPhone } = useSupportPhone();
  const configPhones = useSupportPhones();
  const whatsAppPhone = primarySupportPhone(orderSupportPhones(contactPhone, configPhones));
  return (
    <main
      style={{ maxWidth: 720, margin: '0 auto', paddingBlock: '2.5rem 3rem', paddingInline: 'min(1rem, 5vw)' }}
    >
      <h1 style={{ fontSize: '2rem', fontWeight: 800, margin: '0 0 0.5rem', color: 'var(--text-primary)' }}>
        {t('support.title')}
      </h1>
      <p style={{ margin: '0 0 2rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        {t('support.subtitle')}
      </p>

      <section aria-labelledby="support-contact-title" style={{ marginBottom: '2.5rem' }}>
        <h2 id="support-contact-title" style={sectionTitle}>
          {t('support.contact_title')}
        </h2>
        <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {t('support.contact_intro')}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' }}>
          <a href={`mailto:${SUPPORT_EMAIL}?subject=Soporte%20TriciGo`} style={card}>
            <span style={{ fontSize: '0.95rem', fontWeight: 700 }}>{t('support.contact_email_label')}</span>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
              {SUPPORT_EMAIL}
            </span>
          </a>
          <a href={supportWhatsAppUrl(whatsAppPhone)} target="_blank" rel="noopener noreferrer" style={card}>
            <span style={{ fontSize: '0.95rem', fontWeight: 700 }}>WhatsApp</span>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('support.contact_whatsapp_desc')}</span>
          </a>
          <a href={`tel:${CONTACT_PHONE}`} style={card}>
            <span style={{ fontSize: '0.95rem', fontWeight: 700 }}>{t('support.contact_phone_label')}</span>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{CONTACT_PHONE}</span>
          </a>
        </div>
        <Link href="/contact" style={{ color: 'var(--primary-text)', fontWeight: 600, fontSize: '0.9rem', textDecoration: 'none' }}>
          {t('support.contact_page_link')}
        </Link>
      </section>

      <SupportTickets />

      <section aria-labelledby="support-faq-title">
        <h2 id="support-faq-title" style={sectionTitle}>
          {t('support.faq_title')}
        </h2>
        <div className="faq-list" style={{ margin: 0, maxWidth: 'none' }}>
          {SUPPORT_FAQ_NUMBERS.map((n) => (
            <details
              key={n}
              className="faq-item"
              style={{ paddingInline: 'min(1.25rem, 5vw)', overflowWrap: 'anywhere' }}
            >
              <summary>{t(`support.faq_q${n}`)}</summary>
              <p>{t(`support.faq_a${n}`)}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}
