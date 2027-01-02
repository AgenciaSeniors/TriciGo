'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useTranslation } from '@tricigo/i18n/web';
import { cast } from './StreetScene';
import { drawPickup, rides, shotSeconds, type Driver, type Shot } from './pickupMotion';
import styles from './pickup.module.css';

const drivers = Object.values(cast);
const intro = 1.8;

export function StreetPickup() {
  const { t } = useTranslation('web');
  const scene = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stand = useRef<HTMLDivElement>(null);
  const syncPlayback = useRef<() => void>(() => {});
  const [loadRest, setLoadRest] = useState(false);
  const [driver, setDriver] = useState<Driver>();
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const el = scene.current;
    if (!window.matchMedia) return;
    const ctx = canvas.current?.getContext('2d', { alpha: false });
    const group = stand.current;
    if (!el || !ctx || !group) return;
    let mounted = true;
    let visible = !window.IntersectionObserver;
    let frame = 0;
    let previous = 0;
    let elapsed = -intro;
    let current = 0;
    const shots: Shot[] = [];
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');

    function tick(now: number) {
      if (!ctx || !el || !group || !shots.length) return;
      if (previous) elapsed += Math.min(.1, (now - previous) / 1000);
      previous = now;
      // Hold a parked pickup if the next background is still downloading.
      if (shots.length < 2) elapsed = Math.min(elapsed, 4);
      if (elapsed >= shotSeconds) {
        elapsed -= shotSeconds;
        current = (current + 1) % shots.length;
        setDriver(shots[current].name);
      }
      if (elapsed <= .12) group.style.opacity = String(Math.min(1, Math.max(0, -elapsed / .48)));
      const next = shots.length > 1 ? shots[(current + 1) % shots.length] : undefined;
      drawPickup(ctx, shots[current], next, Math.max(0, elapsed));
      if (shots.length > 1 || elapsed < 4) frame = requestAnimationFrame(tick);
    }

    function sync() {
      if (!ctx || !el || !group || !mounted) return;
      cancelAnimationFrame(frame);
      previous = 0;
      const reduce = preference.matches;
      setReduced(reduce);
      const active = visible && !document.hidden;
      const playing = active && !reduce && el.dataset.paused !== 'true';
      el.dataset.playing = String(playing && shots.length > 0);
      if (active && !reduce) setLoadRest(true);
      if (!shots.length) return;
      if (reduce) {
        elapsed = 3;
        group.style.opacity = '0';
        drawPickup(ctx, shots[current], undefined, elapsed);
      } else if (playing) frame = requestAnimationFrame(tick);
    }

    const observer = window.IntersectionObserver && new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer?.observe(el);
    document.addEventListener('visibilitychange', sync);
    preference.addEventListener('change', sync);
    syncPlayback.current = sync;
    sync();

    async function load() {
      if (!el) return;
      for (const name of drivers) {
        const pair = el.querySelectorAll<HTMLImageElement>(`[data-pair="${name}"] img`);
        if (pair.length !== 2) continue;
        try {
          await Promise.all([pair[0].decode(), pair[1].decode()]);
        } catch { continue; }
        if (!mounted) return;
        shots.push({ name, street: pair[0], vehicle: pair[1] });
        if (shots.length === 1) {
          setDriver(name);
          sync();
        } else if (shots.length === 2 && elapsed >= 4) sync();
      }
    }
    void load();
    return () => {
      mounted = false;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      preference.removeEventListener('change', sync);
      syncPlayback.current = () => {};
    };
  }, [loadRest]);

  useEffect(() => {
    syncPlayback.current();
  }, [paused]);

  return (
    <figure ref={scene} className={styles.scene} data-driver={driver}
      data-ready={!!driver} data-paused={paused}>
      <canvas ref={canvas} width={1260} height={720} role="img"
        aria-label={driver ? t('home.pickup_scene', { driver }) : t('home.demo_cast')} />
      <div hidden>
        {drivers.slice(0, loadRest ? drivers.length : 1).map((name, index) => (
          <div key={name} data-pair={name}>
            <Image src={`/images/escenas/recogida${index ? '-' + name.toLowerCase() : ''}.webp`}
              width={1260} height={720} alt="" loading="eager" unoptimized />
            <Image src={`/images/escenas/${name.toLowerCase()}-llega.webp`}
              width={684} height={rides[name].height} loading="eager" alt="" unoptimized />
          </div>
        ))}
      </div>
      <div className={styles.stand} ref={stand} aria-hidden="true">
        <Image src="/images/escenas/piquera.webp" width={1728} height={576} alt="" priority unoptimized />
        <svg className={styles.birds} viewBox="0 0 100 50" fill="none" stroke="currentColor"
          strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
          <path d="M7 16Q17 13 23 22Q25 12 35 9M46 34Q59 34 63 42Q68 30 81 29M75 9Q81 9 84 15Q87 8 94 7" />
        </svg>
      </div>
      {driver && !reduced && (
        <button type="button" className={styles.toggle} aria-label={t(paused ? 'home.demo_resume' : 'home.demo_pause')}
          onClick={() => setPaused(!paused)}>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d={paused ? 'M4 2l10 6-10 6z' : 'M3 2h4v12H3zm6 0h4v12H9z'} />
          </svg>
        </button>
      )}
    </figure>
  );
}
