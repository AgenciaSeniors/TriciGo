'use client';

import Image from 'next/image';
import s from './home-close.module.css';
import { useState, type ReactNode } from 'react';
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

  const [more, setMore] = useState(false);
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
                  {t('home.hero_title_1')}
                  <br />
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
              <Link
                key={svc.key}
                href={`/${svc.key}`}
                className="service-card"
                style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}
              >
                <StreetScene service={svc.key} />
                <h3>{svc.title}</h3>
                <p>{svc.desc}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <Explore />

      <section className={s.finish}>
        <div className={s.faq}>
          <div className={s.aside}>
            <span className={s.faqLabel}>{t('landing.faq')}</span>
            <h2>
              {t('landing.doubts')} <em>{t('landing.questions')}</em>
            </h2>
            <Link href="/support">{t('landing.help')} →</Link>
            <Image src="/images/escenas/yoel-piensa.webp" alt="" width={215} height={245} unoptimized />
          </div>
          <div>
            <div id="home-questions">
              {[6, 1, 2, 3, 0, 4, 5, 7].map((index, i) => {
                const f = HOME_FAQS[index]!;
                return (
                  <details key={f.q} name="home-faq" hidden={!more && i >= 4} open={i === 0}>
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
                );
              })}
            </div>
            <button
              type="button"
              aria-controls="home-questions"
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              {more ? t('landing.less') : t('landing.more', { total: HOME_FAQS.length })} {more ? '↑' : '↓'}
            </button>
          </div>
        </div>
        <div className={s.apps}>
          {(['client', 'driver'] as const).map((app) => (
            <article key={app}>
              <div className={s.headline}>
                <div>
                  <span>{t('landing.' + app)}</span>
                  <h3>{app === 'driver' ? t('explore.driver0') : 'TriciGo'}</h3>
                </div>
                <Image
                  src={'/images/escenas/' + (app === 'client' ? 'nena' : 'pancho') + '-contento.webp'}
                  width={180}
                  height={190}
                  unoptimized
                  alt=""
                />
              </div>
              <div className={s.stores}>
                <StoreLinks
                  className={s.store}
                  app={app}
                  label={(store) => t(app === 'driver' ? 'explore.start1' : 'landing.get', { store })}
                />
              </div>
            </article>
          ))}
        </div>
        <p className={s.browser}>
          {t('landing.browser')}{' '}
          <Link href="/book" prefetch={false}>
            {t('landing.book')} →
          </Link>
        </p>
      </section>
    </>
  );
}
