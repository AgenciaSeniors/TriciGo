'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';
import { useFeatureFlag } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { Stories, Icon } from './HomeStories';
import { Reasons } from './HomePeople';
import s from './explore.module.css';

function Safety() {
  const { t } = useTranslation('web');
  const [alerts, show] = useState(false);
  return (
    <section id="seguridad" className={s.section} data-topic="safe">
      <div className={s.center}>
        <span className={s.label}>{t('explore.safe0')}</span>
        <h2>
          {t('landing.pickup')} <em>{t('landing.door')}</em>
        </h2>
      </div>
      <div className={s.sequence}>
        {['recogida', 'compartir', 'casa'].map((name, i) => (
          <article key={name}>
            <div className={s.frame}>
              <Image src={'/images/paseo/' + name + '-lite.webp'} fill unoptimized alt="" />
            </div>
            <div className={s.stop} />
            <h3>{t(['landing.step0', 'landing.step1', 'landing.step2'][i]!)}</h3>
            <p>{t(['landing.step0body', 'landing.step1body', 'landing.step2body'][i]!)}</p>
          </article>
        ))}
      </div>
      <div className={s.notice}>
        <Icon name="shield" />
        <div id="sos" aria-live="polite">
          <strong>{t(alerts ? 'landing.alert' : 'landing.sos')}</strong>
          <p>{t(alerts ? 'landing.sms' : 'landing.hold')}</p>
        </div>
        <button type="button" className={s.link} aria-controls="sos" onClick={() => show(!alerts)}>
          {t(alerts ? 'landing.backSOS' : 'landing.alerts')}
        </button>
      </div>
      <Link className={s.link} href="/support#seguridad">
        {t('explore.safeLink')} →
      </Link>
    </section>
  );
}
function Wallet() {
  const { t } = useTranslation('web');
  const [gift, setGift] = useState(false);
  const enabled = useFeatureFlag('diaspora_recharge_enabled');
  return (
    <section className={s.tint} data-topic="money" id="tricicoin">
      <div className={s.section + ' ' + s.wallet}>
        <figure>
          <div className={s.family}>
            <Image
              key={String(gift)}
              src={gift ? '/images/paseo/compartir-lite.webp' : '/images/escenas/familia.webp'}
              fill
              unoptimized
              alt=""
            />
          </div>
          <Image
            className={s.coins}
            src="/images/coins/tricoin-stack.png"
            width={180}
            height={180}
            unoptimized
            alt=""
          />
        </figure>
        <div>
          <span className={s.brand}>
            {t('landing.coinStart')}
            <em>{t('landing.coinEnd')}</em>
          </span>
          <div id="wallet-story" aria-live="polite">
            <h2>
              {t(gift ? 'landing.gift' : 'landing.ride')}{' '}
              <em>{t(gift ? 'landing.yoel' : 'landing.mother')}</em>
            </h2>
            <p>{t(gift ? 'landing.send' : 'landing.recharge')}</p>
            <div className={s.advice}>
              <strong>{t(gift ? 'landing.direct' : 'landing.card')}</strong>
              <p>{t(gift ? 'explore.give1' : 'landing.review')}</p>
            </div>
          </div>
          <div className={s.actions}>
            <button
              type="button"
              className={s.link}
              aria-controls="wallet-story"
              onClick={() => setGift(!gift)}
            >
              {t(gift ? 'landing.backCard' : 'landing.have')} →
            </button>
            {enabled && !gift && (
              <Link className={s.pill} href="/recargar">
                {t('explore.reload0')}
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
function Company() {
  const { t } = useTranslation('web');
  const [role, choose] = useState('office');
  return (
    <section id="empresas" data-topic="business" className={s.section}>
      <div className={s.center}>
        <span className={s.label}>{t('explore.business0')}</span>
        <h2>
          {t('landing.hotel')} <em>{t('landing.team')}</em>
        </h2>
      </div>
      <div className={s.duo}>
        <div className={s.hotel}>
          <Image
            key={role}
            src={'/images/escenas/' + (role === 'office' ? 'recepcion' : 'turno') + '.webp'}
            alt=""
            fill
            unoptimized
          />
        </div>
        <div>
          <div className={s.selector}>
            {['office', 'worker'].map((key) => (
              <button
                type="button"
                key={key}
                aria-pressed={key === role}
                aria-controls="hotel-steps"
                onClick={() => choose(key)}
              >
                {t('landing.' + key)}
              </button>
            ))}
          </div>
          <div aria-live="polite" id="hotel-steps">
            {(role === 'office' ? ['guest', 'clock', 'receipt'] : ['guest', 'travel', 'shield']).map(
              (icon, i) => (
                <div className={s.point} key={role + i}>
                  <Icon name={icon} />
                  <div>
                    <h3>{t('landing.' + role + i)}</h3>
                    <p>{t('landing.' + role + i + 'body')}</p>
                  </div>
                </div>
              ),
            )}
          </div>
        </div>
      </div>
      <div className={s.note}>
        <Icon name="paying" />
        {t('landing.prepaid')}
      </div>
      <div className={s.actions}>
        <Link className={s.pill} href="/empresas/registro">
          {t('explore.company1')}
        </Link>
        <Link className={s.link} href="/empresas">
          {t('explore.company0')} →
        </Link>
      </div>
    </section>
  );
}
function Drivers() {
  const { t } = useTranslation('web');
  const [open, toggle] = useState(false);
  return (
    <section id="conductores" data-topic="driver" className={s.crew}>
      <div className={s.section}>
        <div className={s.top}>
          <div>
            <span className={s.label}>{t('explore.driver0')}</span>
            <h2>
              {t('landing.join')} <em>{t('landing.stand')}</em>
            </h2>
          </div>
          <div>
            <p>{t('landing.drive')}</p>
            <div className={s.actions}>
              <button
                type="button"
                className={s.pill}
                aria-expanded={open}
                aria-controls="requirements"
                onClick={() => toggle(!open)}
              >
                {t(open ? 'landing.backCrew' : 'landing.need')}{' '}
                <span aria-hidden="true">{open ? '↑' : '↓'}</span>
              </button>
              <Link className={s.link} href="/conductores">
                {t('explore.start0')} →
              </Link>
            </div>
          </div>
        </div>
        <div className={s.lower}>
          <div hidden={open} className={s.crewImage}>
            <Image
              unoptimized
              fill
              alt={t('landing.crew')}
              src="/images/blog/bienvenidos-tricigo-cuba.webp"
            />
          </div>
          <div hidden={!open} id="requirements" className={s.requirements}>
            {['motor', 'bike'].map((key) => (
              <div key={key}>
                <Icon name={key === 'bike' ? 'parcel' : 'travel'} />
                <h3>{t('landing.' + key)}</h3>
                <p>{t('landing.' + key + 'body')}</p>
              </div>
            ))}
            <p>{t('landing.plate')}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
export function Explore() {
  return (
    <div className={s.explore}>
      <Reasons />
      <Stories />
      <Safety />
      <Wallet />
      <Company />
      <Drivers />
    </div>
  );
}
