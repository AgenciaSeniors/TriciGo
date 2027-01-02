import { useEffect, useRef } from 'react';
import Image from 'next/image';
import { createBreakers } from './breakers';
import { createSea } from './sea';
import { roadPose, still, type Quality } from './model';
import styles from './journey.module.css';

type Context = CanvasRenderingContext2D;

function shadow(ctx: Context, x: number, y: number, width: number, height: number, alpha: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(width, height);
  const shade = ctx.createRadialGradient(0, 0, .08, 0, 0, 1);
  shade.addColorStop(0, 'rgba(27, 10, 12,' + alpha + ')');
  shade.addColorStop(1, 'rgba(27, 10, 12, 0)');
  ctx.fillStyle = shade;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

// The fork passes in front of the hub. Preserve that occluder while
// rotating the terracotta rims. All anchors use the 1536 × 1024 master.
function riders(ctx: Context, image: HTMLImageElement, angle: number) {
  shadow(ctx, 773, 976, 823, 94, .74);
  for (const x of [264, 1318]) {
    shadow(ctx, x, 1008, 215, 38, .85);
    shadow(ctx, x, 1014, 115, 13, 1);
  }
  ctx.drawImage(image, 0, 0, 1536, 1024);
  for (const [x, y] of [[264, 866], [1318, 874]]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.arc(0, 0, 85, 0, Math.PI * 2);
    ctx.clip();
    if (x > 1000) {
      ctx.beginPath();
      ctx.rect(-90, -90, 180, 180);
      ctx.moveTo(-57, -90);
      ctx.lineTo(-15, -90);
      ctx.lineTo(17, 1);
      ctx.lineTo(-15, 11);
      ctx.closePath();
      ctx.clip('evenodd');
    }
    ctx.rotate(angle);
    ctx.drawImage(image, -x, -y, 1536, 1024);
    ctx.restore();
  }
  // Repaint the stationary fork cap above the rotating rim.
  ctx.drawImage(image, image.naturalWidth * 1299 / 1536, image.naturalHeight * 849 / 1024,
    image.naturalWidth * 40 / 1536, image.naturalHeight * 38 / 1024, 1299, 849, 40, 38);
}

function lantern(ctx: Context, x: number, y: number, height: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(height / 400, height / 400);
  const metal = ctx.createLinearGradient(-8, 0, 8, 0);
  metal.addColorStop(0, '#241820');
  metal.addColorStop(.6, '#754e39');
  metal.addColorStop(1, '#322430');
  ctx.fillStyle = metal;
  ctx.fillRect(-5, -351, 10, 348);
  ctx.fillRect(-9, -73, 18, 72);
  ctx.fillRect(-13, -8, 26, 9);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#433039';
  ctx.beginPath();
  ctx.moveTo(0, -347);
  ctx.bezierCurveTo(-4, -410, 69, -419, 70, -363);
  ctx.stroke();
  ctx.fillStyle = '#fff8c2';
  ctx.shadowColor = '#ffb92b';
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.arc(70, -351, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#3c3031';
  ctx.fill(new Path2D('M48 -355 Q58 -372 70 -368 Q84 -373 92 -355Z'));
  ctx.restore();
}

// Distant gulls coast on the sea breeze, with occasional short wing beats.
function flock(ctx: Context, w: number, h: number, time: number) {
  const unit = Math.min(w, h);
  const x = w * 1.18 - (time * unit * .086 + w * .45) % (w * 1.55);
  const y = h * .247 + Math.sin(time * .65) * unit * .029;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(67,39,44,.78)';
  for (let i = 0; i < 3; i++) {
    const t = time + i * 1.32;
    const glide = Math.sin(t * .86);
    const swing = Math.sin(10 * t) * Math.max(0, glide) ** 3;
    const wing = unit * (.018 - i * .003);
    const px = x + i * .065 * unit;
    const py = y + Math.sin(t * .5) * unit * .017 + (i === 1 ? .034 : -.012) * unit;
    ctx.lineWidth = Math.max(1, wing * .12);
    ctx.beginPath();
    ctx.moveTo(px - wing, py - (.24 + swing * .82) * wing);
    ctx.quadraticCurveTo(px - wing * .36, py - (.5 + swing * .36) * wing, px, py);
    ctx.quadraticCurveTo(px + wing * .4, py - (.5 + swing * .36) * wing, px + wing, py - (.22 + swing * .84) * wing);
    ctx.stroke();
  }
  ctx.restore();
}

function frame(ctx: Context, images: HTMLImageElement[], seconds: number, progress: number, full: boolean, impactTime: number, sea: ReturnType<typeof createSea>, breakers: ReturnType<typeof createBreakers>) {
  const { width: w, height: h } = ctx.canvas;
  const [sky, street, taxi] = images;
  const pose = roadPose(seconds, progress);
  const mobile = w < h;
  const scale = Math.min(w * (mobile ? .91 : .6) / 1536, h * .51 / 1024);
  const top = h * .64;
  const waterWidth = Math.max(w * 1.12, top * sky.naturalWidth / sky.naturalHeight);
  const waterHeight = waterWidth * sky.naturalHeight / sky.naturalWidth;
  const pan = (w - waterWidth) * .65 - (pose.bay - 93) * scale;
  const skyY = top - waterHeight;
  ctx.drawImage(sky, pan, skyY, waterWidth, waterHeight + 1);
  const horizon = skyY + waterHeight * .632;
  sea(ctx, sky, seconds, horizon, top, pan, waterWidth);
  breakers(ctx, impactTime, top, (pose.bay - 93) * scale);
  if (full && horizon > 0) flock(ctx, w, Math.min(h, horizon * 2.3), seconds);
  if (street.naturalWidth) {
    const width = h * 1.42;
    const curb = h * .774;
    const repeat = (from: number, to: number, y: number, height: number, speed: number) => {
      const offset = pose.road * scale * speed % width;
      for (let x = -offset; x < w; x += width) {
        ctx.drawImage(street, 0, from * street.naturalHeight, street.naturalWidth,
          (to - from) * street.naturalHeight, x, y, width + 1, height + 1);
      }
    };
    repeat(.085, .522, top, curb - top, .76);
    repeat(.525, 1, curb, h - curb, 1);
    if (full) {
      const gap = Math.max(w * .95, h);
      for (let x = gap * .09 - pose.road * scale * .76 % gap; x < w; x += gap) {
        lantern(ctx, x, curb - h * .014, h * .49);
      }
    }
  }
  const travelFactor = mobile ? .29 : 1;
  const x = w / 2 + (pose.travel - 420) * scale * travelFactor;
  ctx.save();
  ctx.translate(x - 768 * scale, h * .91 - 1014 * scale);
  ctx.scale(scale, scale);
  riders(ctx, taxi, pose.angle - pose.travel * (1 - travelFactor) / 147);
  ctx.restore();
}

export function Coast({ player, quality, motion, label }: { player: { current: { position(): number | undefined } | null }; quality: Quality; motion: boolean; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const clock = useRef(0);
  const detailed = quality === 'full';
  useEffect(() => {
    const element = canvas.current;
    const scene = element?.parentElement;
    const ctx = element?.getContext('2d', { alpha: false });
    if (!ctx || !element || !scene) return;
    if (!motion) {
      if (quality === 'lite') element.style.opacity = '0';
      return;
    }
    const sea = createSea(detailed);
    const breakers = createBreakers(detailed);
    const images = Array.from(scene.querySelectorAll('img'));
    let watching = false;
    let visible = !window.IntersectionObserver;
    let disposed = false;
    let raf = 0;
    let previous = 0;
    let progress = .5;
    const draw = (now: number) => {
      if (disposed || !watching || !visible || document.hidden) return;
      if (previous) clock.current += Math.min(.075, (now - previous) / 1000);
      previous = now;
      frame(ctx, images, clock.current, progress, detailed, player.current?.position() ?? clock.current, sea, breakers);
      element.style.opacity = '1';
      raf = requestAnimationFrame(draw);
    };
    const sync = () => {
      cancelAnimationFrame(raf);
      previous = 0;
      if (visible && !document.hidden && watching && !disposed) raf = requestAnimationFrame(draw);
    };
    const measure = () => {
      const rect = scene.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, detailed ? 2 : 1.25, 1920 / Math.max(1, rect.width));
      if (!watching) return;
      element.width = Math.max(1, Math.round(rect.width * ratio));
      element.height = Math.max(1, Math.round(rect.height * ratio));
      sync();
    };
    const onScroll = () => {
      if (!visible) return;
      const section = scene.closest('section') ?? scene;
      progress = (.72 * innerHeight - section.getBoundingClientRect().top) /
        (.45 * innerHeight + section.offsetHeight);
    };
    const observer = window.IntersectionObserver && new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      onScroll();
      sync();
    });
    observer?.observe(scene);
    const resize = window.ResizeObserver && new ResizeObserver(measure);
    resize?.observe(scene);
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', sync);
    // Don't call decode() on lazy images before the browser needs them.
    const ready = () => {
      if (disposed || watching || images.length !== 3 ||
          !images.every(image => image.complete && image.naturalWidth)) return;
      watching = true;
      onScroll();
      measure();
    };
    images.forEach(image => image.addEventListener('load', ready));
    ready();
    return () => {
      disposed = true;
      images.forEach(image => image.removeEventListener('load', ready));
      cancelAnimationFrame(raf);
      resize?.disconnect();
      observer?.disconnect();
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [detailed, motion, quality, player]);

  return (
    <div className={styles.coast} role="img" aria-label={label}>
      <Image alt="" src={still('bahia', detailed)} unoptimized width={1770} height={755} />
      <Image alt="" src={still('muro', detailed)} unoptimized width={1536} height={512} />
      <Image alt="" src={still('viajeros', detailed)} unoptimized width={1050} height={700} />
      <canvas ref={canvas} />
    </div>
  );
}
