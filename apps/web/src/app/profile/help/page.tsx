'use client';

import { useState, useEffect, useId } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { LoadingScreen } from '@/components/ui/LoadingScreen';
import { PageHeader } from '@/components/ui/PageHeader';
import styles from '@/components/ui/info.module.css';
import { Button } from '@/components/ui/Button';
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
  // Keep each answer linked to its question across filtering and locale changes.
  const faqItems = [
    {
      question: t('help.q1_question', { defaultValue: '¿Cómo pido un viaje?' }),
      answer: t('help.q1_answer', { defaultValue: 'Abre la app, ingresa tu destino, elige el tipo de vehículo y confirma. Un conductor será asignado en minutos.' }),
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
      question: t('help.q6_question', { defaultValue: '¿Qué hago si olvidé algo en el vehículo?' }),
      answer: t('help.q6_answer', { defaultValue: 'Ve a tu historial de viajes, selecciona el viaje y usa la opción "Reporte de objeto perdido". Te conectaremos con el conductor.' }),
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

  if (authLoading) return <LoadingScreen message={t('help.loading', { defaultValue: 'Cargando...' })} />;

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
    <main className={styles.page}>
      <div className={styles.content}>
        <PageHeader
          backHref="/profile"
          backLabel={t('back', { ns: 'common' })}
          title={t('help.title', { defaultValue: 'Ayuda' })}
        />
        <section>
          <h2>{t('help.faq_title', { defaultValue: 'Preguntas frecuentes' })}</h2>
          <input
            className={styles.search}
            style={{ background: 'var(--surface)', color: 'inherit' }}
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOpenId(null);
            }}
            placeholder={t('profile.help_search_faqs', { ns: 'common' })}
            aria-label={t('profile.help_search_faqs', { ns: 'common' })}
          />
          <Card flush>
            {shownItems.length === 0 && (
              <p role="status" className={styles.empty}>
                {t('profile.help_no_faq_results', { ns: 'common' })}
              </p>
            )}
            {shownItems.map((item) => (
              <div key={item.id}>
                <Button
                  variant="row"
                  aria-expanded={openId === item.id}
                  aria-controls={`${answerId}-${item.id}`}
                  onClick={() => setOpenId(openId === item.id ? null : item.id)}
                >
                  <span>{item.question}</span>
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </Button>
                <div id={`${answerId}-${item.id}`} hidden={openId !== item.id} className={styles.answer}>
                  {openId === item.id && item.answer}
                </div>
              </div>
            ))}
          </Card>
        </section>
        <Card>
          <h2>{t('help.contact_title', { defaultValue: '¿Necesitas más ayuda?' })}</h2>
          <p>{t('help.contact_desc', { defaultValue: 'Nuestro equipo de soporte está disponible para ayudarte.' })}</p>
          <a href="mailto:soporte@tricigo.com" className={styles.mail} style={{ maxWidth: '100%' }}>
            soporte@<wbr />tricigo.com
          </a>
        </Card>
      </div>
    </main>
  );
}
