'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { StartingFare } from './FareCard';
import styles from './how.module.css';

const steps = [1, 2, 3, 4];
const poses = ['yoel-habla', 'nena-contento', 'yoel-piensa', 'pancho-contento'];

const frames = ['pick', 'ask', 'search', 'accepted'];

function Scene({ step }: { step: number }) {
  const { t } = useTranslation('web');
  return <>
    <div className={styles.caption}>
      <div className={styles.words}>
        <strong>{t('home.guide_story_' + step)}</strong>
        {step === 2 && <div className={styles.fare}>
          <StartingFare detail />
          <span>{t('home.guide_floor')}</span>
        </div>}
        {step === 3 && <div className={styles.dots} aria-hidden="true"><i/><i/><i/></div>}
      </div>
      <Image className={styles.person} src={'/images/escenas/' + poses[step - 1] + '.webp'} width={360} height={454} alt="" unoptimized />
    </div>
    {/* Original TG-8 passenger screen sheets. Only the light "after" viewport
        is visible. Keep QA fares and the driver profile outside the frame. */}
    <div className={styles.device} aria-hidden="true">
      <div className={styles.display}>
        <Image className={styles.sheet} src={'/images/escenas/app-' + frames[step - 1] + '.webp'}
          width={2020} height={1143} alt="" unoptimized draggable={false} />
        <span className={styles.pulse} />
      </div>
    </div>
  </>;
}

export function HowItWorks() {
  const { t } = useTranslation('web');
  const stage = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = stage.current;
    if (!el || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stop = () => { if (media.matches) setPlaying(false); };
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
    const canStart = !media.matches && !nav.connection?.saveData;
    setPlaying(canStart);
    let inView = !window.IntersectionObserver;
    const update = () => setVisible(!document.hidden && inView);
    const observer = window.IntersectionObserver && new IntersectionObserver(([entry]) => {
      inView = !!entry?.isIntersecting && entry.intersectionRatio >= .45;
      update();
    }, { threshold: [0, .45] });
    observer?.observe(el);
    update();
    media.addEventListener('change', stop);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer?.disconnect();
      media.removeEventListener('change', stop);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  const run = playing && visible;
  useEffect(() => {
    if (!run) return;
    const id = window.setTimeout(() => {
      if (step < steps.length) setStep(step + 1);
      else { setPlaying(false); setFinished(true); }
    }, 5600);
    return () => window.clearTimeout(id);
  }, [step, run]);

  function select(n: number) {
    setStep(n);
    setFinished(false);
    setPlaying(false);
  }

  return (
    <section className="section section--gray" aria-labelledby="how-title" data-how="">
      <div className="container">
        <h2 id="how-title" className="section-title text-center">{t('home.how_title')}</h2>
        <p className="section-subtitle text-center">{t('home.guide_intro')}</p>
        <div className={styles.layout}>
          <ol className={styles.list}>
            {steps.map(n => <li key={n} data-selected={n === step}>
              <h3><button type="button" aria-controls="how-scene" aria-pressed={step === n} onClick={() => select(n)}>
                <span aria-hidden="true">{n}</span>{t('home.guide_title_' + n)}
              </button></h3>
              <p>{t('home.guide_text_' + n)}</p>
            </li>)}
          </ol>
          <div className={styles.stage} ref={stage} data-playing={run}>
            <div className={styles.panel} id="how-scene" data-step={step}>
              <div className={styles.label}>{t('home.guide_example')}<b>{step} / {steps.length}</b></div>
              <div className={styles.screen} key={step}><Scene step={step} /></div>
            </div>
            <div className={styles.controls}>
              {steps.map(n => <button key={n} type="button" aria-label={t('home.guide_title_' + n)} aria-pressed={step === n} onClick={() => select(n)}>{n}</button>)}
              <button type="button" className={styles.play} onClick={() => {
                if (finished) { setStep(1); setFinished(false); }
                setPlaying(!playing);
              }} aria-label={t(finished ? 'home.guide_replay' : playing ? 'home.guide_pause' : 'home.guide_play')}>
                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d={finished ? 'M3 4v6h6M3 10a9 9 0 1 1 2 8' : playing ? 'M8 5v14M16 5v14' : 'M7 4l12 8-12 8Z'} />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
