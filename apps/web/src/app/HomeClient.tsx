'use client';

import type { ReactNode } from 'react';
import { HowItWorks } from '@/components/HowItWorks';
import { Explore } from '@/components/Explore';
import { StreetPickup } from '@/components/StreetPickup';
import { StreetScene } from '@/components/StreetScene';
import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n/web';
import { HOME_FAQS } from '@/lib/home-faq';
import { StoreLinks } from '@/components/ui/StoreButtons';

export default function HomeClient({ opening }: { opening?: ReactNode } = {}) {
  const { t } = useTranslation('web');

  const services = [
    { key: 'triciclo', title: t('home.service_triciclo'), desc: t('home.service_triciclo_desc') },
    { key: 'moto', title: t('home.service_moto'), desc: t('home.service_moto_desc') },
    { key: 'auto', title: t('home.service_auto'), desc: t('home.service_auto_desc') },
    { key: 'mensajeria', title: t('home.service_mensajeria'), desc: t('home.service_mensajeria_desc') },
  ] as const;

  return (
    <>
      {/* ── Hero ── */}
      {opening ?? (
      <section className="section ride-intro">
        <div className="container">
          <div className="hero">
            <div>
              <h1>
                {t('home.hero_title_1')}<br />
                <span style={{ color: 'var(--primary-display)' }}>{t('home.hero_title_2')}</span>
              </h1>
              <p>{t('home.hero_subtitle')}</p>
              <div className="hero__buttons">
                <Link href="/book" prefetch={false} className="btn-base btn-primary-solid">
                  {t('home.hero_cta')}
                </Link>
              </div>
              <div className="hero__store-buttons">
                <StoreLinks className="btn-store" />
              </div>
            </div>
            <StreetPickup />
          </div>
        </div>
      </section>
      )}

      <HowItWorks />

      {/* ── Services ── */}
      <section id="servicios" className="section">
        <div className="container">
          <h2 className="section-title text-center">{t('home.services_title')}</h2>
          <p className="section-subtitle text-center" style={{ maxWidth: 500, margin: '0.75rem auto 0' }}>
            {t('home.services_subtitle')}
          </p>
          <div className="services-grid">
            {services.map((svc) => (
              <Link key={svc.key} href={`/${svc.key}`} className="service-card" style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}>
                <StreetScene service={svc.key} />
                <h3>{svc.title}</h3>
                <p>{svc.desc}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <Explore />

      {/* ── Preguntas frecuentes ── */}
      <section className="section section--gray">
        <div className="container">
          <div style={{ textAlign: 'center', maxWidth: 620, margin: '0 auto' }}>
            <span className="bento-eyebrow">Dudas</span>
            <h2 className="section-title">Preguntas frecuentes</h2>
            <p className="section-subtitle">
              Lo que más nos preguntan sobre cómo viajar con TriciGo.
            </p>
          </div>

          <div className="faq-list">
            {HOME_FAQS.map((f, i) => (
              <details key={i} className="faq-item">
                <summary>{f.q}</summary>
                <p>
                  {f.a}
                  {f.link && (
                    <>
                      {' '}
                      <Link href={f.link.href}>{f.link.label}</Link>
                    </>
                  )}
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* ── Download CTA ── */}
      <section className="section section--orange">
        <div className="container">
          <div className="download-cta">
            <div>
              <h2>{t('home.download_cta_title')}</h2>
              <p>{t('home.download_cta_subtitle')}</p>
            </div>
            <div className="download-cta__buttons">
              <StoreLinks className="btn-store btn-store--white" />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
