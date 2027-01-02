'use client';
import Image from 'next/image';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { lowData } from './HomePeople';
import s from './stories.module.css';

const icons: Record<string, string> = {
  travel: 'M3 15v-4l3-6h12l3 6v7h-3v-2H6v2H3zM3 11h18M6 13.5h2m8 0h2',
  guest: 'M15 21v-2a6 6 0 0 0-12 0v2M9 3a4 4 0 1 0 .01 8A4 4 0 0 0 9 3M18 7v8m-4-4h8',
  parcel: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M8 4.5l9 5',
  paying: 'M20 8V5H5a2 2 0 0 0 0 4h16v11H5a2 2 0 0 1-2-2V7m18 6h-5v3h5',
  problem: 'M3 17V9a9 9 0 0 1 18 0v8q0 4-7 4M3 10h4v7H3m18-7h-4v7h4',
  shield: 'M12 2l9 4v6q-1 7-9 10-8-3-9-10V6zM8 12l3 3 5-6',
  clock: 'M12 3a9 9 0 1 0 .01 18A9 9 0 0 0 12 3M12 7v5l3 2',
  receipt: 'M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2zM9 9h6m-6 5h4',
};
export function Icon({ name }: { name: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
const choices = [
  ['travel', 'paseo/parada-lite', 'paseo/parada-lite', '100%', '#352014', 'parada'],
  ['guest', 'paseo/recogida-lite', 'paseo/compartir-lite', '49%', '#44211a', ''],
  ['parcel', 'escenas/panaderia', 'escenas/entrega', '54%', '#392416', ''],
  ['paying', 'escenas/familia', 'escenas/familia', '63%', '#422619', 'saldo'],
  ['problem', 'paseo/casa-lite', 'paseo/casa-lite', '70%', '#151728', 'historial'],
] as const;

export function Stories() {
  const { t } = useTranslation('web');
  const [index, select] = useState(0);
  const [detail, expand] = useState(false);
  const [auto, setAuto] = useState(false);
  const [visible, show] = useState(false);
  const [hover, pause] = useState(false);
  const section = useRef<HTMLElement>(null);
  const [name, picture, second, focus, tone, shot] = choices[index]!;
  const key = name + (detail ? 'Detail' : '');
  const stop = () => setAuto(false);
  useEffect(() => {
    const el = section.current;
    if (!el) return;
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let inView = !window.IntersectionObserver;
    const sync = () => show(inView && !document.hidden);
    const observer = window.IntersectionObserver
      ? new IntersectionObserver(
          ([entry]) => {
            inView = !!entry?.isIntersecting;
            sync();
          },
          { threshold: 0.2 },
        )
      : null;
    observer?.observe(el);
    sync();
    const link = () => {
      const url = new URL(location.href);
      const target = url.hash === '#para-otra-persona' ? 'guest' : url.searchParams.get('accion');
      const selected = choices.findIndex((item) => item[0] === target);
      if (selected >= 0) {
        stop();
        select(selected);
        expand(false);
      }
    };
    setAuto(!lowData() && !media?.matches);
    link();
    media?.addEventListener?.('change', stop);
    window.addEventListener('hashchange', link);
    document.addEventListener('visibilitychange', sync);
    return () => {
      observer?.disconnect();
      media?.removeEventListener?.('change', stop);
      window.removeEventListener('hashchange', link);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  // A browser may suppress CSS animations. The progress ring only illustrates
  // the interval, it must never decide whether the next story is shown.
  const running = auto && visible && !hover;
  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => {
      select((current) => (current + 1) % choices.length);
    }, 12_000);
    return () => window.clearTimeout(timer);
  }, [index, running]);
  const copy = (id: string, back: boolean) => (
    <>
      <div className={s.eyebrow}>{t('landing.' + id + 'Label')}</div>
      <div className={s.mockHeading}>{t('landing.' + id + 'Title')}</div>
      <p>{t('landing.' + id + 'Text')}</p>
      <span className={s.more} data-return={back}>
        {t(back ? 'landing.back' : 'landing.' + id + 'More')}
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M4 12h16m-7-7 7 7-7 7" />
        </svg>
      </span>
    </>
  );
  return (
    <section
      ref={section}
      id="funciones"
      className={s.stories}
      data-motion="true"
      onFocusCapture={(e) => {
        if (e.target.matches(':focus-visible')) stop();
      }}
    >
      <h2>
        {t('landing.all')} <em>{t('landing.can')}</em>
      </h2>
      <div
        className={s.bar}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') pause(true);
        }}
        onPointerLeave={() => pause(false)}
      >
        {choices.map(([id], i) => (
          <button
            type="button"
            key={id}
            id={id === 'guest' ? 'para-otra-persona' : undefined}
            aria-controls="moment"
            aria-pressed={i === index}
            onClick={() => {
              stop();
              select(i);
              expand(false);
            }}
          >
            <Icon name={id} />
            {id === 'guest' || id === 'problem' ? (
              <>
                <span className={s.long}>{t('explore.' + id + '0')}</span>
                <span className={s.short}>{t('landing.' + id + 'Short')}</span>
              </>
            ) : (
              t('explore.' + id + '0')
            )}
          </button>
        ))}
      </div>
      <div
        className={s.stage + ' ' + s.fresh}
        data-pic={name === 'travel' ? 'parada' : name}
        data-shot={!!(detail && shot)}
        style={{ '--tone': tone, '--focus': focus } as CSSProperties}
      >
        <button
          type="button"
          aria-label={t(auto ? 'landing.pause' : 'landing.play')}
          className={s.playback}
          onClick={() => {
            pause(false);
            expand(false);
            setAuto(!auto);
          }}
        >
          <svg aria-hidden="true" viewBox="0 0 44 44" fill="currentColor">
            {running && (
              <circle
                key={name}
                className={s.timer}
                pathLength="100"
                r="19"
                cx="22"
                cy="22"
                fill="none"
                strokeWidth="2"
                transform="rotate(-90 22 22)"
              />
            )}
            <path d={auto ? 'M16 14h4v16h-4zM24 14h4v16h-4z' : 'M17 13v18l14-9z'} />
          </svg>
        </button>
        <div className={s.view} key={key}>
          <Image
            className={s.photo}
            src={'/images/' + (detail ? second : picture) + '.webp'}
            width={1600}
            height={900}
            alt=""
            unoptimized
          />
          {detail && shot && (
            <div className={s.capture} data-shot={shot}>
              <Image
                src={shot === 'parada' ? '/images/escenas/app-ask.webp' : '/images/paseo/inicio-app.webp'}
                alt=""
                width={shot === 'parada' ? 2020 : 420}
                height={shot === 'parada' ? 1143 : 853}
                unoptimized
              />
            </div>
          )}
        </div>
        {/* Reserve the tallest translation without preloading the other scenes. */}
        {choices.flatMap(([id]) =>
          [id, id + 'Detail'].map((item, n) => (
            <div className={s.text + ' ' + s.measure} aria-hidden="true" key={'measure' + item}>
              {copy(item, n === 1)}
            </div>
          )),
        )}
        <div className={s.text} id="moment" aria-live={auto ? 'off' : 'polite'} aria-atomic="true">
          <div key={key} className={s.narrative}>
            <div className={s.eyebrow}>{t('landing.' + key + 'Label')}</div>
            <h3>{t('landing.' + key + 'Title')}</h3>
            <p>{t('landing.' + key + 'Text')}</p>
          </div>
          <button
            type="button"
            className={s.more}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') pause(true);
            }}
            onPointerLeave={() => pause(false)}
            data-return={detail}
            onClick={() => {
              stop();
              expand(!detail);
            }}
          >
            {t(detail ? 'landing.back' : 'landing.' + key + 'More')}
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d="M4 12h16m-7-7 7 7-7 7" />
            </svg>
          </button>
        </div>
      </div>
    </section>
  );
}
