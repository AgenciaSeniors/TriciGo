import { useEffect, useRef, useState } from 'react';
import { lowData } from '../HomePeople';
import { createCoast, phoneAt } from './motion';

export function useCoast(inspecting: boolean) {
  const art = useRef<HTMLDivElement>(null);
  const renderer = useRef<ReturnType<typeof createCoast> | null>(null);
  const elapsed = useRef(0);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = art.current;
    if (!el || !window.Path2D || !window.requestAnimationFrame) return;
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const preference = () => {
      if (media?.matches) setPaused(true);
    };
    preference();
    if (media?.matches) elapsed.current = 5.5;
    let mounted = true;
    let inView = !window.IntersectionObserver;
    const visibility = () => setVisible(inView && !document.hidden);
    const observer = window.IntersectionObserver
      ? new IntersectionObserver(([entry]) => {
          inView = !!entry?.isIntersecting;
          visibility();
        })
      : null;
    observer?.observe(el);
    visibility();
    document.addEventListener('visibilitychange', visibility);
    media?.addEventListener?.('change', preference);
    const resize = () => {
      renderer.current?.resize();
      renderer.current?.draw(elapsed.current);
    };
    const sizing = window.ResizeObserver ? new ResizeObserver(resize) : null;
    const load = async () => {
      const layers = Array.from(el.querySelectorAll<HTMLImageElement>('img[data-layer]'));
      await Promise.all(layers.map((img) => img.decode()));
      if (!mounted) return;
      renderer.current = createCoast(el, lowData());
      renderer.current.draw(elapsed.current);
      el.dataset.animated = 'true';
      if (sizing) sizing.observe(el);
      else window.addEventListener('resize', resize);
      setReady(true);
    };
    // Leave the server-rendered artwork and booking action in place on decode or canvas failure.
    void load().catch(() => {
      if (mounted) renderer.current = null;
    });
    return () => {
      mounted = false;
      observer?.disconnect();
      sizing?.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', visibility);
      media?.removeEventListener?.('change', preference);
      delete el.dataset.animated;
      renderer.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || paused || inspecting || !visible) return;
    let frame: number;
    let last: number | undefined;
    function tick(now: number) {
      if (last !== undefined) elapsed.current += Math.min(0.065, (now - last) / 1000);
      last = now;
      renderer.current?.draw(elapsed.current);
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ready, visible, paused, inspecting]);

  return {
    art,
    ready,
    paused,
    toggle: () => setPaused((value) => !value),
    restart: () => {
      elapsed.current = 0;
      renderer.current?.draw(0);
      setPaused(false);
    },
    currentScreen: () => (ready ? phoneAt(elapsed.current).page : 1),
  };
}
