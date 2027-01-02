'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { StoreLinks } from '../ui/StoreButtons';
import { useCoast } from './useCoast';
import s from './coast.module.css';

// The light, current viewport in each passenger screenshot sheet is 480 × 1067.
function PassengerScreen({ pickup = false }: { pickup?: boolean }) {
  return (
    <Image
      className={s.sheet}
      src={pickup ? '/images/escenas/app-pick.webp' : '/images/escenas/app-ask.webp'}
      width={2020}
      height={1143}
      alt=""
      unoptimized
      draggable={false}
      loading="eager"
    />
  );
}

export function CoastHero() {
  const { t } = useTranslation('web');
  const dialog = useRef<HTMLDialogElement>(null);
  const [screen, setScreen] = useState<number | null>(null);
  const { art, ready, paused, toggle, restart, currentScreen } = useCoast(screen !== null);
  return (
    <section className={s.banner} data-coast="" aria-labelledby="coast-title">
      <div className={s.hero}>
        <div className={s.copy}>
          <h1 id="coast-title">
            {t('home.hero_title_1')} <br />
            <em>{t('home.hero_title_2')}</em>
          </h1>
          <p>{t('home.hero_subtitle')}</p>
          <Link className={s.book} href="/book" prefetch={false}>
            {t('home.hero_cta')}
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d="M3 12h17m-7-7 7 7-7 7" />
            </svg>
          </Link>
          <div className={s.stores}>
            <StoreLinks className={s.store} label={(store) => t('landing.get', { store })} />
          </div>
        </div>
        <div className={s.art} ref={art}>
          <Image
            data-layer=""
            className={s.bay}
            src="/images/paseo/bahia-lite.webp"
            width={890}
            height={379}
            unoptimized
            alt=""
            loading="eager"
          />
          <Image
            data-layer=""
            className={s.road}
            src="/images/paseo/muro-lite.webp"
            width={800}
            height={267}
            unoptimized
            alt=""
            loading="eager"
          />
          <picture>
            <source
              media="(min-width: 960px) and (min-resolution: 1.5dppx), (min-width: 1600px)"
              srcSet="/images/paseo/viajeros.webp"
            />
            <Image
              data-layer=""
              className={s.cab}
              src="/images/paseo/viajeros-lite.webp"
              width={620}
              height={413}
              loading="eager"
              unoptimized
              alt={t('home.coast_scene')}
            />
          </picture>
          <canvas aria-hidden="true" className={s.water} />
          <canvas aria-hidden="true" className={s.riders} />
          <button
            type="button"
            className={s.phone}
            aria-label={t('home.coast_zoom')}
            aria-haspopup="dialog"
            onClick={() => {
              if (!dialog.current?.showModal) return;
              setScreen(currentScreen());
              dialog.current.showModal();
            }}
          >
            <span className={s.display}>
              <PassengerScreen pickup />
              <span data-pulse="" className={s.pulse} />
            </span>
            <span className={s.display} data-selection="">
              <PassengerScreen />
              <svg className={s.trace} viewBox="0 0 480 1067" fill="none" aria-hidden="true">
                <path
                  d="M315 440 274 438 243 446 233 395 205 395 167 379"
                  pathLength="1"
                  stroke="#fff6bb"
                  strokeLinecap="round"
                  strokeWidth="5"
                  strokeDasharray=".15 1.15"
                  opacity="0"
                />
                <rect
                  x="23"
                  y="567"
                  width="434"
                  height="87"
                  rx="18"
                  stroke="#ff5900"
                  strokeWidth="6"
                  fill="#ffaa49"
                  fillOpacity=".15"
                  opacity="0"
                />
              </svg>
            </span>
          </button>
        </div>
        {ready && (
          <div className={s.controls}>
            <button type="button" aria-label={t('home.demo_replay')} onClick={restart}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3.8 11a8.5 8.5 0 1 1 2 6.7M3.8 4.8v6.4h6.4" />
              </svg>
            </button>
            <button type="button" aria-label={t(paused ? 'home.demo_resume' : 'home.demo_pause')} onClick={toggle}>
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" stroke="none">
                {paused ? <path d="M6 3 21 12 6 21Z" /> : <path d="M5 4h5v16H5zm9 0h5v16h-5z" />}
              </svg>
            </button>
          </div>
        )}
      </div>
      <dialog
        ref={dialog}
        className={s.viewer}
        aria-labelledby="coast-app"
        onClose={() => setScreen(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <button
          type="button"
          className={s.close}
          aria-label={t('home.coast_close')}
          onClick={() => dialog.current?.close()}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m5 5 14 14M5 19 19 5" />
          </svg>
        </button>
        <div className={s.large}>{screen !== null && <PassengerScreen pickup={screen === 0} />}</div>
        <div className={s.steps}>
          <strong id="coast-app">{t('home.coast_app')}</strong>
          {['coast_pickup', 'coast_vehicles'].map((key, i) => (
            <button type="button" key={key} aria-pressed={i === screen} onClick={() => setScreen(i)}>
              {t('home.' + key)}
            </button>
          ))}
          <small>{t('home.coast_note')}</small>
        </div>
      </dialog>
    </section>
  );
}
