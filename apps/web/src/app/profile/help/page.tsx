'use client';

import { useState, useEffect, useId } from 'react';
import Link from 'next/link';
import { getSupabaseClient } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';

/** Lower case and without accents, so "cancelacion" finds "cancelación". */
function searchable(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export default function HelpPage() {
  const { t } = useTranslation('web');
  const [search, setSearch] = useState('');
  const [userId, setUserId] = useState<string | null>(null);
  const [user, setUser] = useState<any>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const answerId = useId();
  const [openId, setOpenId] = useState<number | null>(null);

  // FAQ items live inside the component so each question/answer resolves
  // through the active locale (es/en/pt). Defaults keep the exact Spanish
  // copy as the fallback when a key is missing.
  // Identify each question before filtering. Restoring the saved language can reorder matches.
  const faqItems = [
    {
      question: t('help.q1_question', { defaultValue: '¿Cómo pido un viaje?' }),
      answer: t('profile.faq_a1', { ns: 'common' }),
    },
    {
      question: t('help.q2_question', { defaultValue: '¿Cuáles son los métodos de pago?' }),
      answer: t('help.q2_answer', { defaultValue: 'Aceptamos efectivo y TriciCoin. Puedes comprar TriciCoin con tarjeta y elegir tu método preferido en tu perfil.' }),
    },
    {
      question: t('help.q3_question', { defaultValue: '¿Cómo cancelo un viaje?' }),
      // The app's approved answer. The web's own one said a cancellation fee
      // may apply; cancelling has cost rating, not money, since 00372 (TG-18).
      answer: t('profile.faq_a3', { ns: 'common' }),
    },
    {
      question: t('help.q4_question', { defaultValue: '¿Qué son los TriciCoins?' }),
      answer: t('help.q4_answer', { defaultValue: 'TriciCoin es el crédito de viaje prepago de TriciGo. Puedes ganarlo con referidos, promociones y quests, y se usa únicamente para pagar viajes dentro de la app. No es dinero ni una moneda, y no se puede convertir a efectivo.' }),
    },
    {
      question: t('help.q5_question', { defaultValue: '¿Cómo contacto a mi conductor?' }),
      answer: t('help.q5_answer', { defaultValue: 'Una vez asignado el conductor, puedes llamarlo o enviarle un mensaje directamente desde la app.' }),
    },
    {
      question: t('profile.faq_q2', { ns: 'common' }),
      answer: t('profile.faq_a2', { ns: 'common' }),
    },
    {
      question: t('profile.faq_q9', { ns: 'common' }),
      answer: t('help.promo_answer', { apply: t('rider:ride.apply_promo') }),
    },
    {
      question: t('help.q6_question', { defaultValue: '¿Qué hago si olvidé algo en el vehículo?' }),
      answer: t('help.q6_answer', { defaultValue: 'Abre el viaje en tu historial. Si aparece «Reportar objeto perdido», pulsa ese botón. Si no aparece, ve a Perfil → Soporte → Nuevo ticket e indica en qué viaje perdiste el objeto y cómo es.' }),
    },
    {
      question: t('help.q7_question', { defaultValue: '¿Cómo funciona el botón SOS?' }),
      answer: t('help.q7_answer', { defaultValue: 'Durante un viaje, puedes presionar el botón SOS para alertar a tus contactos de confianza y compartir tu ubicación en tiempo real.' }),
    },
  ].map((item, id) => ({ ...item, id }));

  const query = searchable(search.trim());
  const shownItems = query
    ? faqItems.filter((item) => searchable(`${item.question} ${item.answer}`).includes(query))
    : faqItems;

  useEffect(() => {
    getSupabaseClient().auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user?.id ?? null);
      setUser(session?.user ?? null);
      setAuthLoading(false);
    });
  }, []);

  if (authLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
        <p style={{ color: 'var(--text-tertiary)' }}>{t('help.loading', { defaultValue: 'Cargando...' })}</p>
      </div>
    );
  }

  if (!userId) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '1rem' }}>
        <p style={{ color: 'var(--text-secondary)' }}>{t('help.login_prompt', { defaultValue: 'Inicia sesión para acceder a la ayuda' })}</p>
        <Link href="/login" style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}>
          {t('help.login_link', { defaultValue: 'Iniciar sesión' })}
        </Link>
      </div>
    );
  }

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '2rem 1rem', background: 'var(--bg-card)', minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '2rem' }}>
        <Link href="/profile" aria-label={t('back', { ns: 'common' })} style={{ color: 'var(--text-primary)', textDecoration: 'none', marginRight: '1rem' }}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <h1 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>{t('help.title', { defaultValue: 'Ayuda' })}</h1>
      </div>

      {/* FAQ Accordion */}
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.75rem' }}>
          {t('help.faq_title', { defaultValue: 'Preguntas frecuentes' })}
        </h2>
        {/* Same search as the app's help screen, with its texts (TG-18). */}
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOpenId(null);
          }}
          placeholder={t('profile.help_search_faqs', { ns: 'common' })}
          aria-label={t('profile.help_search_faqs', { ns: 'common' })}
          style={{
            display: 'block',
            width: '100%',
            boxSizing: 'border-box',
            marginBottom: '0.75rem',
            padding: '0.7rem 1rem',
            borderRadius: '0.75rem',
            border: '1.5px solid var(--border)',
            background: 'var(--bg-card)',
            color: 'var(--text-primary)',
            fontSize: '0.95rem',
            fontFamily: 'inherit',
          }}
        />
        <div style={{
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          overflow: 'hidden',
        }}>
          {shownItems.length === 0 && (
            <p style={{ margin: 0, padding: '1rem 1.25rem', fontSize: '0.9rem', color: 'var(--text-tertiary)', textAlign: 'center' }}>
              {t('profile.help_no_faq_results', { ns: 'common' })}
            </p>
          )}
          {shownItems.map((item, index) => (
            <div key={item.id} style={{ borderBottom: index < shownItems.length - 1 ? '1px solid var(--border-light)' : 'none' }}>
              <button
                type="button"
                aria-expanded={openId === item.id}
                aria-controls={`${answerId}-${item.id}`}
                onClick={() => setOpenId(openId === item.id ? null : item.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  width: '100%',
                  padding: '1rem 1.25rem',
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  // Keep the focus ring inside the rounded list's clipping edge.
                  borderRadius: '1rem',
                  outlineOffset: '-4px',
                  textAlign: 'left',
                }}
              >
                <span style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)', flex: 1, paddingRight: '0.75rem' }}>
                  {item.question}
                </span>
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="var(--text-tertiary)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{
                    transform: openId === item.id ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 0.2s',
                    flexShrink: 0,
                  }}
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
              <div
                id={`${answerId}-${item.id}`}
                hidden={openId !== item.id}
                style={{ padding: '0 1.25rem 1rem', fontSize: '0.9rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}
              >
                {openId === item.id && item.answer}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Contact Section */}
      <div style={{
        background: 'var(--bg-page)',
        borderRadius: '1rem',
        padding: '1.5rem min(1.5rem, 5vw)',
        textAlign: 'center',
      }}>
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
          <polyline points="22,6 12,13 2,6" />
        </svg>
        <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: '0.75rem 0 0.5rem', color: 'var(--text-primary)' }}>
          {t('help.contact_title', { defaultValue: '¿Necesitas más ayuda?' })}
        </h3>
        <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
          {t('help.contact_desc', { defaultValue: 'Nuestro equipo de soporte está disponible para ayudarte.' })}
        </p>
        <a
          href="mailto:soporte@tricigo.com"
          style={{
            display: 'inline-block',
            maxWidth: '100%',
            overflowWrap: 'anywhere',
            padding: '0.75rem min(1.5rem, 5vw)',
            background: 'var(--primary)',
            color: 'var(--on-primary)',
            borderRadius: '0.75rem',
            textDecoration: 'none',
            fontSize: '0.9rem',
            fontWeight: 600,
          }}
        >
          soporte@<wbr />tricigo.com
        </a>
      </div>
    </main>
  );
}
