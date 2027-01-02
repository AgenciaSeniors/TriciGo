'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { StartingFare } from './FareCard';
import { DemoMap } from './DemoMap';
import { cast } from './StreetScene';
import styles from './street.module.css';

export function RideDemo({ comparison = false }: { comparison?: boolean }) {
  const { t } = useTranslation('web');
  const vehicles = Object.keys(cast) as (keyof typeof cast)[];
  const [vehicle, setVehicle] = useState<keyof typeof cast>(comparison ? 'auto' : 'triciclo');
  const [intro, setIntro] = useState(!comparison);
  const [coast, setCoast] = useState(false);
  const driver = cast[vehicle];
  const figure = useRef<HTMLElement>(null);
  const [interactive, setInteractive] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [visible, setVisible] = useState(false);
  const [playback, setPlayback] = useState<'running' | 'paused' | 'finished'>('running');
  const [run, setRun] = useState(0);

  useEffect(() => {
    setInteractive(true);
    const element = figure.current;
    if (!element || !window.matchMedia || !window.IntersectionObserver) return;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!preference.addEventListener) return;
    const updatePreference = () => setEnabled(!preference.matches);
    let inView = false;
    const updateVisibility = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      updateVisibility();
    });
    // Listen to the two stage boundaries. Animations on the labels and
    // progress bars also bubble and must not advance the demonstration.
    const advance = (event: AnimationEvent) => {
      if (!(event.target instanceof Element) || preference.matches) return;
      if (event.target.hasAttribute('data-cast')) setIntro(false);
      if (event.target.hasAttribute('data-journey')) setPlayback('finished');
    };
    element.addEventListener('animationend', advance);
    updatePreference();
    observer.observe(element);
    preference.addEventListener('change', updatePreference);
    document.addEventListener('visibilitychange', updateVisibility);
    return () => {
      element.removeEventListener('animationend', advance);
      observer.disconnect();
      preference.removeEventListener('change', updatePreference);
      document.removeEventListener('visibilitychange', updateVisibility);
    };
  }, []);

  const motion = !enabled ? 'static' : playback === 'running' && !visible ? 'paused' : playback;
  const labels = { triciclo: t('home.service_triciclo'), moto: t('home.service_moto'), auto: t('home.service_auto'), confort: t('book.service_confort') };
  const action = playback === 'finished' ? t('home.demo_replay')
    : playback === 'paused' ? t('home.demo_resume') : t('home.demo_pause');

  function toggle() {
    if (playback === 'finished') {
      setIntro(!comparison);
      setRun((old) => old + 1);
    }
    setPlayback(playback === 'running' ? 'paused' : 'running');
  }

  function choose(id: keyof typeof cast) {
    setIntro(false);
    setVehicle(id);
    if (playback === 'finished') {
      setRun((old) => old + 1);
      setPlayback('running');
    }
  }

  return (
    <figure ref={figure} aria-label={t('home.fare_sample')} className={styles.demo} data-motion={motion} data-intro={intro}>
      <div className={styles.sequence}>
        <div className={styles.stage}>
          <DemoMap key={run} coast={coast} src={`/images/vehicles/markers/${vehicle}@3x.png`} />
          {!intro && (
            <div className={styles.portrait} key={driver}>
              <Image width={240} height={215} unoptimized src={`/images/escenas/${driver.toLowerCase()}-llega.webp`} alt="" />
              <strong>{driver}</strong>
            </div>
          )}
          {intro && (
            <div className={styles.piquera} data-cast="">
              <Image src="/images/escenas/piquera.webp" width={1728} height={576} priority unoptimized alt={t('home.demo_cast')} />
              <div aria-hidden="true">{Object.values(cast).map((name) => <b key={name}>{name}</b>)}</div>
            </div>
          )}
        </div>
        <ol key={`steps-${run}`} className={styles.steps}>
          <li>{t('home.how_step1_title')}
            <select style={{background:'var(--bg-card)',color:'var(--text-primary)'}} aria-label={t('home.how_step1_title')} disabled={!interactive} value={coast ? 'coast' : 'prado'}
              onChange={(event) => { setCoast(event.target.value === 'coast'); choose(vehicle); }}>
              <option value="prado">{t('home.demo_prado')}</option>
              <option value="coast">{t('home.demo_malecon')}</option>
            </select>
          </li>
          <li>{t('home.fare_heading')}<StartingFare vehicle={vehicle} /></li>
          <li>{t('home.demo_arrival')}<strong aria-live="polite">{labels[vehicle]}</strong></li>
        </ol>
        <div className={styles.options} role="group" aria-label={t('home.demo_vehicle')}>
          {vehicles.map((id) => (
            <button
              key={id}
              type="button"
              disabled={!interactive}
              aria-pressed={vehicle === id}
              onClick={() => choose(id)}
            >
              <Image src={`/images/vehicles/selection/${id}.png`} width={48} height={48} alt="" unoptimized />
              {labels[id]}
            </button>
          ))}
        </div>
      </div>
      <figcaption className={styles.caption}>
        <span className={styles.fullLabel}>{t('home.fare_sample')}</span>
        <span className={styles.shortLabel}>{t('home.demo_example')}</span>
        <button type="button" onClick={toggle} disabled={!enabled}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            {playback === 'running' ? <path d="M3 2h4v12H3zm6 0h4v12H9z" /> : <path d="M3 1l11 7-11 7z" />}
          </svg>
          {action}
        </button>
        {!comparison && (
          <button type="button" disabled={!interactive || playback === 'finished'} onClick={() => {
            if (intro) choose(vehicle);
            else {
              setIntro(true);
              setRun((old) => old + 1);
            }
          }}>{intro ? t(enabled ? 'home.demo_skip' : 'home.demo_map') : t('home.demo_return')}</button>
        )}
      </figcaption>
    </figure>
  );
}
