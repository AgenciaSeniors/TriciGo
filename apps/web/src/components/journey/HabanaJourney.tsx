'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useTranslation } from '@tricigo/i18n/web';
import { StoreLinks } from '../ui/StoreButtons';
import { AppExample } from '../AppExample';
import { createAmbience } from './ambience';
import { Coast } from './Coast';
import { art, preferences, still, type Preference } from './model';
import { useQuality } from './useQuality';
import styles from './journey.module.css';

const passenger = 'Yoel';
const vehicles = ['Pancho', 'Yani', 'Rafa', 'Mariela'];
const services = ['home.service_triciclo', 'home.service_moto', 'home.service_auto', 'book.service_confort'];

function ServiceCast({ running }: { running: boolean }) {
  const { t } = useTranslation('web');
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setIndex(n => (n + 1) % 4), 3400);
    return () => clearInterval(timer);
  }, [running]);
  return <ul className={styles.cast} data-index={index}>
    {vehicles.map((name, i) => <li key={name} data-lit={i === index}>
      <Image src={art(name.toLowerCase() + '.webp')} alt="" width={56} height={56} unoptimized />
      <strong>{name}</strong>{t(services[i])}
    </li>)}
  </ul>;
}

function Demo({ mode }: { mode: 'request' | 'share' | 'payment' }) {
  const { t } = useTranslation('web');
  const [shown, setShown] = useState(false);
  const feature = mode === 'request' ? 'precio' : mode === 'share' ? 'compartir' : 'tricicoin';
  const label = mode === 'request' ? 'paseo.price' : mode === 'share' ? 'home.demo_open' : 'paseo.balance';
  return (
    <div className={styles.demo}>
      <button type="button" aria-expanded={shown} onClick={() => setShown(!shown)}>
        {t(shown ? (mode === 'request' ? 'home.fare_close' : 'home.demo_close') : label)} <span aria-hidden="true">{shown ? '−' : '+'}</span>
      </button>
      {shown && <AppExample feature={feature} />}
    </div>
  );
}

export function HabanaJourney() {
  const { t } = useTranslation('web');
  const { choice, quality: requested, reduced, saving, select } = useQuality();
  const [sound, setSound] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const [mutedMotion, setMutedMotion] = useState(false);
  const [failedDetail, setFailedDetail] = useState(false);
  const [current, setCurrent] = useState(1);
  const [visible, setVisible] = useState(true);
  const route = useRef<HTMLDivElement>(null);
  const settings = useRef<HTMLDetailsElement>(null);
  const player = useRef<ReturnType<typeof createAmbience> | null>(null);
  const [volume, setVolume] = useState(40);
  const quality = failedDetail ? 'lite' : requested;
  const animate = quality !== 'lite' && !mutedMotion && !reduced;
  const running = animate && visible;
  const detail = quality === 'full';

  useEffect(() => {
    const node = route.current;
    if (!node) return;
    const chapters = Array.from(node.querySelectorAll<HTMLElement>('[data-chapter]'));
    let frame = 0;
    const read = () => {
      frame = 0;
      const height = window.innerHeight;
      const bounds = node.getBoundingClientRect();
      setVisible(!document.hidden && bounds.top < height && bounds.bottom > 74);
      node.style.setProperty('--tools-rise', Math.min(0, bounds.bottom - height) + 'px');
      if (bounds.top >= height || bounds.bottom <= 0) return;
      let active = 1;
      for (const chapter of chapters) {
        const rect = chapter.getBoundingClientRect();
        if (rect.top < height * .55) active = Number(chapter.dataset.chapter);
        if (rect.top > height || rect.bottom < 0) continue;
        const p = (height - rect.top) / (rect.height + height);
        chapter.style.setProperty('--progress', p.toFixed(4));
      }
      setCurrent(active);
    };
    const update = () => { if (!frame) frame = requestAnimationFrame(read); };
    const onVisibility = () => { if (document.hidden) setVisible(false); else update(); };
    const close = (event: Event) => {
      if (settings.current && !settings.current.contains(event.target as Node)) settings.current.open = false;
    };
    read();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('pointerdown', close);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pointerdown', close);
      player.current?.stop();
      player.current = null;
    };
  }, []);

  useEffect(() => {
    if (!visible || !sound) {
      if (!visible && sound) setSound(false);
      player.current?.stop();
      player.current = null;
      return;
    }
    player.current?.setScene(current, volume / 100);
  }, [current, sound, visible, volume]);

  function toggleSound() {
    setAudioError(false);
    if (sound) {
      setSound(false);
      return;
    }
    try {
      const session = createAmbience(() => {
        if (player.current !== session) return;
        setAudioError(true);
        setSound(false);
      });
      player.current = session;
      setSound(true);
      void session.start().catch(() => {
        if (player.current !== session) return;
        setAudioError(true);
        setSound(false);
      });
    } catch {
      setAudioError(true);
      setSound(false);
    }
  }

  return (
    <div ref={route} onErrorCapture={event => {
      if (detail && event.target instanceof HTMLImageElement) setFailedDetail(true);
    }} className={styles.journey} data-journey="" data-running={running} data-quality={quality} data-scroll={!reduced && quality !== 'lite'}>
      <a className={styles.skip} href="#servicios">{t('paseo.skip')}</a>
      <section className={styles.parada} data-chapter="1">
        <picture>
          <source media="(max-width: 800px)" srcSet={still('vertical', detail)} />
          <Image src={still('parada', detail)} alt={t('paseo.stand')} width={1672} height={941} unoptimized loading="eager" fetchPriority="high" />
        </picture>
        <div className={styles.petals} aria-hidden="true"><i/><i/><i/><i/><i/></div>
        <div className={styles.copy}>
          <h1>{t('paseo.title')}<br/><span>{t('paseo.subtitle')}</span></h1>
          <p>{t('paseo.lead')}</p>
          <Link href="/book" prefetch={false} className={`btn-base btn-primary-solid ${styles.cta}`}>
            {t('home.hero_cta')}
            <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.3" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12h17m-7-7 7 7-7 7"/></svg>
          </Link>
          <div className={styles.stores}><StoreLinks className="btn-store" /></div>
        </div>
      </section>
      <section className={styles.request} data-chapter="2">
        <div className={styles.words}>
          <small>{t('paseo.request')}</small>
          <h2>{t('paseo.question')}</h2>
          <p>{t('paseo.requestCopy')}</p>
          <Demo mode="request" />
        </div>
        <div className={styles.device} aria-hidden="true">
          <div className={styles.phone}>
            <Image src={art('inicio-app.webp')} width={420} height={853} unoptimized alt="" />
            <div>{t('home.demo_prado')} <span>→</span> {t('home.demo_malecon')}</div>
          </div>
          <div className={styles.bubble}>
            <Image src={art(passenger.toLowerCase() + '.webp')} alt="" width={57} height={57} unoptimized />
            <span><strong>{passenger}</strong>{t('home.demo_message')}</span>
          </div>
        </div>
      </section>
      <section data-chapter="3" className={styles.piquera}>
        <small>{t('paseo.standBy')}</small>
        <h2>{t('paseo.drivers')}</h2>
        <Image className={styles.drivers} alt={t('paseo.dispatch')} src={still('piquera', detail)} width={1728} height={576} unoptimized />
        <ServiceCast running={running && current === 3} />
        <div className={styles.accepted}>
          <Image src={art(vehicles[0].toLowerCase() + '.webp')} alt="" width={48} height={48} unoptimized />
          <span><strong>{vehicles[0]}</strong> · {t('home.demo_reply')}</span>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="m5 12 4 4 10-10"/></svg>
        </div>
      </section>
      <section className={styles.pickup} data-chapter="4">
        <picture>
          <source media="(max-width: 800px)" srcSet={still('recogida-movil', detail)} />
          <Image alt={t('paseo.curbAlt')} src={still('recogida', detail)} width={1510} height={850} unoptimized />
        </picture>
        <div className={styles.caption}>
          <small>{t('home.demo_pickup')}</small>
          <h2>{t('paseo.curb')}</h2>
        </div>
      </section>
      <section className={styles.drive} data-chapter="5">
        <div className={styles.tracking}>
          <Coast player={player} quality={quality} motion={animate} label={t('paseo.ride')} />
          <h2>{t('paseo.coast')}</h2>
        </div>
      </section>
      <section data-chapter="6" className={styles.window}>
        <Image alt={t('paseo.insideAlt')} src={still('ventanilla', detail)} width={1600} height={900} unoptimized />
        <div className={styles.caption}><h2>{t('paseo.inside')}</h2></div>
      </section>
      <section data-chapter="7" className={styles.security}>
        <Image alt={t('paseo.family')} src={still('compartir', detail)} width={1416} height={796} unoptimized />
        <div className={styles.words}>
          <small>{t('paseo.safe')}</small>
          <h2>{t('paseo.message')}</h2>
          <p>{t('paseo.safeBody')}</p>
          <Demo mode="share" />
        </div>
      </section>
      <section data-chapter="8" className={styles.pay}>
        <div className={styles.words}>
          <small>{t('book.payment_tricicoin')}</small>
          <h2>{t('paseo.payment')}</h2>
          <p>{t('paseo.paymentBody')}</p>
          <Demo mode="payment" />
        </div>
        <div className={styles.coins} aria-hidden="true">
          <Image src="/images/coins/tricoin-stack.png" width={180} height={180} alt="" unoptimized />
          <Image src="/images/coins/tricoin-small.png" width={64} height={64} alt="" unoptimized />
        </div>
      </section>
      <section className={styles.arrival} data-chapter="9">
        <Image alt={t('paseo.bye')} src={still('casa', detail)} width={1600} height={900} unoptimized />
        <div className={styles.caption}>
          <small>{t('paseo.home')}</small>
          <h2>{t('paseo.thanks')}</h2>
          <Link href="/book" prefetch={false} className="btn-base btn-primary-solid">{t('home.hero_cta')}</Link>
        </div>
      </section>
      {visible && <div className={styles.tools}>
        <button type="button" title={t('paseo.sound')} aria-label={t('paseo.sound')} aria-pressed={sound} onClick={toggleSound}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 9h4l5-5v16l-5-5H3Z"/><path d={sound ? 'M16 8q4 4 0 8m3-11q7 7 0 14' : 'M16 10l5 5m0-5-5 5'} /></svg>
        </button>
        {quality !== 'lite' && !reduced && <button type="button" title={t(mutedMotion ? 'home.demo_resume' : 'home.demo_pause')} aria-label={t(mutedMotion ? 'home.demo_resume' : 'home.demo_pause')} onClick={() => setMutedMotion(!mutedMotion)}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path strokeWidth="3" d={mutedMotion ? 'M7 5l11 7-11 7Z' : 'M8 5v14m8-14v14'}/></svg>
        </button>}
        <details ref={settings} onKeyDown={e => {
          if (e.key === 'Escape') {
            e.currentTarget.open = false;
            e.currentTarget.querySelector('summary')?.focus();
          }
        }}>
          <summary title={t('paseo.settings')} aria-label={t('paseo.settings')}>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></svg>
          </summary>
          <div className={styles.options}>
            <label>{t('paseo.volume')} · {volume}%
              <input type="range" min="0" max="100" step="5" value={volume} onChange={e => setVolume(Number(e.target.value))} />
            </label>
            <label>{t('paseo.quality')}
              <select style={{background:'var(--bg-card)',color:'var(--text-primary)'}} value={choice} disabled={saving} onChange={e => { setFailedDetail(false); select(e.target.value as Preference); }}>
                {preferences.map(mode => <option key={mode} value={mode}>{t('paseo.' + mode)}</option>)}
              </select>
            </label>
            <span>{t('paseo.active')} · {t('paseo.' + quality)}</span>
            {saving && <span>{t('paseo.saved')}</span>}
            {reduced && <span>{t('paseo.quiet')}</span>}
            <a href="#servicios" onClick={() => { if (settings.current) settings.current.open = false; }}>{t('paseo.skip')} ↓</a>
          </div>
        </details>
        {audioError && <span role="status" className={styles.error}>{t('paseo.noSound')}</span>}
      </div>}
    </div>
  );
}
