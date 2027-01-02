import { useEffect, useRef } from 'react';
import Image from 'next/image';
import { useTranslation } from '@tricigo/i18n/web';
import s from './people.module.css';

// Pivots and masks in the original WebP coordinates. Only the moving
// part is redrawn, at source resolution, for the duration of one gesture.
const parts = [
  [96, 363, 'M3 322 Q32 259 97 259 Q158 256 178 333 L115 357 Q82 336 72 355 L41 344Z', -10, 0],
  [123, 163, 'M46 42H191V137L166 163Q125 194 83 162L50 141Z', 5, 0],
  [60, 224, 'M0 181H45L61 214L51 239H0Z', 13, -4],
  [369, 399, 'M166 0H549V389L448 415H293L190 371Z', -4, 7],
] as const;

function animate(img: HTMLImageElement, frame: HTMLCanvasElement, i: number, delay: number) {
  const w = img.naturalWidth,
    h = img.naturalHeight;
  if (!w || !h || !window.Path2D) return;
  const [cx, cy, d, degree, dy] = parts[i]!;
  const mask = new Path2D(d);
  const layer = () => {
    const l = document.createElement('canvas');
    l.width = w;
    l.height = h;
    return l;
  };
  const base = layer(),
    piece = layer();
  frame.width = w;
  frame.height = h;
  const b = base.getContext('2d'),
    m = piece.getContext('2d'),
    c = frame.getContext('2d');
  if (!b || !m || !c) return;
  b.drawImage(img, 0, 0);
  m.clip(mask);
  m.drawImage(img, 0, 0);
  b.clip(mask);
  b.clearRect(0, 0, w, h);
  const fill = (path: string, color: string) => {
    b.fillStyle = color;
    b.fill(new Path2D(path));
  };
  if (i === 0) {
    fill('M42 352 Q79 267 165 245 L194 335 L108 366Z', '#99607d');
    b.drawImage(img, 146, 369, 22, 40, 82, 265, 93, 97);
    b.drawImage(img, 190, 299, 26, 48, 172, 277, 23, 69);
  }
  if (i === 1) fill('M84 146H161L170 168L126 191L77 166Z', '#83452b');
  if (i === 2) fill('M38 232L63 211L66 229L49 241Z', '#f1d9ba');
  if (i === 3) fill('M306 360H428L425 434L307 439Z', '#84462c');

  const start = performance.now() + delay;
  let request = 0;
  function reset() {
    cancelAnimationFrame(request);
    img.style.visibility = '';
    frame.hidden = true;
    frame.width = 0;
  }
  const tick = (ts: number) => {
    const u = (ts - start) / [1250, 920, 820, 910][i]!;
    if (u >= 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      reset();
      return;
    }
    if (u > 0) {
      frame.hidden = false;
      img.style.visibility = 'hidden';
      c.clearRect(0, 0, w, h);
      const envelope = Math.sin(Math.PI * u) ** 2;
      const v =
        envelope * (i === 0 ? Math.sin(u * Math.PI * 5) : i === 1 ? Math.sin(u * Math.PI * 2.45 - 0.95) : 1);
      c.drawImage(base, 0, 0);
      c.save();
      c.translate(cx, cy + dy * v);
      c.rotate((v * degree * Math.PI) / 180);
      if (i === 0) c.scale(1, 1 - 0.115 * envelope * (1 + Math.cos(5 * Math.PI * u)));
      c.drawImage(piece, -cx, -cy);
      c.restore();
    }
    request = requestAnimationFrame(tick);
  };
  request = requestAnimationFrame(tick);
  return reset;
}
export function lowData() {
  const net = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string; downlink?: number };
    }
  ).connection;
  return net?.saveData || net?.effectiveType?.includes('2g') || (net?.downlink ?? Infinity) < 2;
}
const people = [
  ['Nena', 'nena-contento', 'price'],
  ['Pancho', 'pancho-habla', 'who'],
  ['Yoel', 'yoel-contento', 'where'],
  ['Keyla', 'keyla-habla', 'package'],
] as const;
function Portrait({ index }: { index: number }) {
  const { t } = useTranslation('web');
  const [name, image] = people[index]!;
  const button = useRef<HTMLButtonElement>(null);
  const play = useRef<((delay: number) => void) | null>(null);
  useEffect(() => {
    const el = button.current,
      img = el?.querySelector('img'),
      canvas = el?.querySelector('canvas');
    if (!img || !canvas || !el || !window.matchMedia) return;
    let stop: (() => void) | undefined;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let observer: IntersectionObserver | undefined;
    const run = (delay: number) => {
      if (!img.complete || reduce.matches) return;
      observer?.disconnect();
      stop?.();
      stop = animate(img, canvas, index, delay);
    };
    play.current = run;
    function onLoad() {
      if (lowData() || !window.IntersectionObserver || reduce.matches || !el) return;
      observer = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting) run(index * 175);
        },
        { threshold: 0.4 },
      );
      observer.observe(el);
    }
    if (img.complete) onLoad();
    else img.addEventListener('load', onLoad);
    return () => {
      stop?.();
      observer?.disconnect();
      img.removeEventListener('load', onLoad);
      play.current = null;
    };
  }, [index]);
  return (
    <button
      type="button"
      ref={button}
      data-person={name.toLowerCase()}
      className={s.portrait}
      aria-label={t('explore.greet', { name })}
      onClick={() => play.current?.(0)}
    >
      <Image src={'/images/escenas/' + image + '.webp'} alt="" width={360} height={454} unoptimized />
      <canvas aria-hidden="true" hidden />
    </button>
  );
}
export function Reasons() {
  const { t } = useTranslation('web');
  return (
    <section id="por-que" className={s.section}>
      <div className={s.content}>
        <h2 className={s.title}>
          {t('explore.why0')
            .split(/(TriciGo)/)
            .map((part) => (part === 'TriciGo' ? <span key={part}>{part}</span> : part))}
        </h2>
        <div className={s.list}>
          {people.map(([name, , id], index) => (
            <article className={s.one} key={id} data-reason={id}>
              <Portrait index={index} />
              <div>
                <span className={s.nombre}>{name}</span>
                <h3 className={s.label}>{t('explore.' + id + '0')}</h3>
                <p className={s.body}>{t('explore.' + id + '1')}</p>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
