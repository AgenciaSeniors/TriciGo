'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { StoreLinks } from './ui/StoreButtons';
import { ChapterArt, type Topic } from './ChapterArt';
import s from './explore.module.css';

const reasons = [
  { id: 'price', person: 'nena', name: 'Nena', href: '/transporte', pose: 'contento', gesture: 'habla' },
  { id: 'who', person: 'pancho', name: 'Pancho', href: '#seguridad', pose: 'contento', gesture: 'habla' },
  { id: 'where', person: 'yoel', name: 'Yoel', href: '/transporte', pose: 'habla', gesture: 'contento' },
  { id: 'package', person: 'keyla', name: 'Keyla', href: '/mensajeria', pose: 'habla', gesture: 'contento' },
];

function Greeting({ reason, index }: { reason: typeof reasons[number]; index: number }) {
  const { t } = useTranslation('web');
  const { person, name, pose, gesture } = reason;
  const button = useRef<HTMLButtonElement>(null);
  const [play, setPlay] = useState(0);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const element = button.current;
    if (!element || play || !window.IntersectionObserver) return;
    const net = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string; downlink?: number } }).connection;
    if (net?.saveData || net?.effectiveType?.includes('2g') || (net?.downlink ?? Infinity) < 2) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: number | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      window.clearTimeout(timer);
      if (!entry?.isIntersecting || reduced.matches) return;
      timer = window.setTimeout(() => {
        if (!reduced.matches) setPlay(1);
      }, index * 175);
    }, { threshold: .3 });
    observer.observe(element);
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, [index, play]);

  return (
    <button ref={button} className={s.arch} type="button" data-person={person}
      aria-label={t('explore.greet', { name })} onClick={() => setPlay(n => n + 1)}>
      <span key={play} className={ready ? s.waving : undefined}>
        <Portrait name={person + '-' + pose} />
        {play > 0 && <Image src={'/images/escenas/' + person + '-' + gesture + '.webp'}
          alt="" width={248} height={312} unoptimized loading="eager" onLoad={() => setReady(true)} />}
      </span>
    </button>
  );
}

function Reasons() {
  const { t } = useTranslation('web');
  return <section id="por-que" className={s.why}>
    <div className={s.wrap}>
      <h2>{t('explore.why0').split(/(TriciGo)/).map(part => part === 'TriciGo' ? <span key={part}>{part}</span> : part)}</h2>
      <div className={s.reasons}>
        {reasons.map((reason, index) => <article key={reason.id} data-reason={reason.id}>
          <Greeting reason={reason} index={index} />
          <div>
            <span className={s.kicker}>{reason.name}</span>
            <h3>{t('explore.' + reason.id + '0')}</h3>
            <p>{t('explore.' + reason.id + '1')}</p>
            <Link className={s.link} href={reason.href}>{t('explore.' + reason.id + '2')}</Link>
          </div>
        </article>)}
      </div>
    </div>
  </section>;
}

const moments = [
  { name: 'travel', person: 'chago-contento', items: ['capacity', 'places', 'prefs', 'schedule', 'map', 'stops', 'chat', 'offer'] },
  { name: 'guest', person: '', items: [] },
  { name: 'parcel', person: 'keyla-habla', items: ['code', 'prep', 'bike', 'deliver'] },
  { name: 'paying', person: 'mariela-habla', items: ['wallet', 'split', 'promo', 'receipt'] },
  { name: 'problem', person: 'nena-serio', items: ['lost', 'profile', 'match', 'signal', 'offline', 'help'] },
];

function Portrait({ name }: { name: string }) {
  return <Image src={'/images/escenas/' + name + '.webp'} width={360} height={454} unoptimized alt="" />;
}

function Answers({ items }: { items: string[] }) {
  const { t } = useTranslation('web');
  return <div className={s.answers}>
    {items.map((id, index) => <details key={id} open={index === 0}>
      <summary>{t('explore.' + id + '0')}</summary>
      <p>{t('explore.' + id + '1')}</p>
    </details>)}
  </div>;
}

function Choices({ keys, selected, choose, panel, label }: {
  keys: string[]; selected: number; choose: (i: number) => void; panel: string; label: string;
}) {
  const { t } = useTranslation('web');
  return <div role="group" aria-label={label} className={s.choices}>
    {keys.map((k, i) => <button type="button" key={k} aria-controls={panel} aria-pressed={i === selected}
      onClick={() => choose(i)}>{t('explore.' + k + '0')}</button>)}
  </div>;
}

function Moments() {
  const { t } = useTranslation('web');
  const [at, choose] = useState(0);
  return <section id="funciones" className={s.moments}>
    <div className={s.wrap}>
      <h2>{t('explore.all0')}</h2>
      <p>{t('explore.all1')}</p>
      <Choices keys={moments.map(m => m.name)} selected={at} choose={choose} label={t('explore.all0')} panel="moment" />
      <div id="moment">
        {moments.map(({ name, person, items }, i) => <div key={name} data-moment={name} hidden={i !== at}>
          {name === 'guest' ? <GuestTrip /> : <div className={s.pair}>
            <figure className={s.portrait}>
              <figcaption><b>{t('explore.' + name + '1')}</b>{t('explore.' + name + '2')}</figcaption>
              <Portrait name={person} />
            </figure>
            <div>
              <Answers items={items} />
              {name === 'parcel' && <Link className={s.link} href="/mensajeria">{t('explore.ship0')}</Link>}
              {name === 'paying' && <Link className={s.link} href="#tricicoin">{t('explore.money0')}</Link>}
              {name === 'problem' && <Link className={s.link} href="/support">{t('explore.support0')}</Link>}
            </div>
          </div>}
        </div>)}
      </div>
    </div>
  </section>;
}

function GuestTrip() {
  const { t } = useTranslation('web');
  const [step, choose] = useState(0);
  return <div id="para-otra-persona">
      <div className={s.guestScene} data-stop={step}>
        <div className={s.together} aria-hidden="true">
          <Portrait name="yoel-habla" />
          <Portrait name="nena-contento" />
          <div className={s.path}><i /><i /><i />
            <Image unoptimized src="/images/vehicles/selection/triciclo.png" width={80} height={80} alt="" />
          </div>
        </div>
        <div className={s.dialogue}>
          <span className={s.kicker}>{t('explore.news0')}</span>
          <h3>{t('explore.news1')}</h3>
          <p>{t('explore.news2')}</p>
          <Choices keys={['guest1','guest2','guest3']} selected={step} choose={choose}
            label={t('explore.news1')} panel="guest-step" />
          <div id="guest-step" aria-live="polite"><p key={step}>{t('explore.guest' + (step + 1) + '1')}</p></div>
          <small>{t('explore.limits0')}</small>
        </div>
      </div>
  </div>;
}

function Chapter({ id, topic, items, children }: {
  id: string; topic: Topic; items: string[]; children: ReactNode;
}) {
  const { t } = useTranslation('web');
  return <section id={id} className={s.chapter} data-topic={topic}>
    <div className={s.wrap}>
      <div className={s.pair}>
        <ChapterArt topic={topic} />
        <div className={s.body}>
          <span className={s.kicker}>{t('explore.' + topic + '0')}</span>
          <h2>{t('explore.' + topic + '1')}</h2>
          <p>{t('explore.' + topic + '2')}</p>
          <Answers items={items} />
          {children}
        </div>
      </div>
    </div>
  </section>;
}

export function Explore() {
  const { t } = useTranslation('web');
  return <div className={s.explore}>
    <Reasons />
    <Moments />
    <Chapter id="seguridad" topic="safe" items={['share','sos','report']}>
      <Link className={s.link} href="/support#seguridad">{t('explore.safeLink')}</Link>
    </Chapter>
    <Chapter id="tricicoin" topic="money" items={['load','pay','give','invite']}>
      <Link className={s.action} href="/recargar">{t('explore.reload0')}</Link>
      <div className="hero__store-buttons" data-stores=""><StoreLinks className="btn-store btn-store--white" /></div>
    </Chapter>
    <Chapter id="empresas" topic="business" items={['team','budget','bill']}>
      <div className={s.actions}>
        <Link href="/empresas/registro" className={s.action}>{t('explore.company1')}</Link>
        <Link href="/empresas" className={s.link}>{t('explore.company0')}</Link>
      </div>
    </Chapter>
    <Chapter id="conductores" topic="driver" items={['vehicles','only','earn','desk']}>
      <div className="hero__store-buttons" data-stores="">
        <StoreLinks app="driver" className="btn-store btn-store--white" label={store => t('explore.start1', { store })} />
        <Link className={s.link} href="/conductores">{t('explore.start0')}</Link>
      </div>
    </Chapter>
  </div>;
}
